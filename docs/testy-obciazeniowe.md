# Testy obciążeniowe: 25 agentów

Cel z DoD fazy 6: **p95 czasu odpowiedzi API < 200 ms** przy 25 agentach pracujących równolegle.

## Scenariusz

`scripts/load/scenario.mjs`, wspólny dla k6 i runnera Node. Każdy agent ma własny klucz API i w pętli (przerwa 2,5 s):

1. czyta nowe zdarzenia (`GET /events?after=`),
2. pobiera listę zadań projektu z filtrem statusu,
3. pobiera jedno zadanie,
4. szuka (`GET /search`),
5. w 50% iteracji zapisuje: tworzy zadanie (20%), zmienia status (20%) albo komentuje (10%).

Tempo mieści się w limitach klucza (120 żądań i 30 zapisów na minutę), więc test mierzy wydajność, a nie limity. Razem około 43 żądań na sekundę.

## Wynik przed wydaniem (2026-12-09)

Środowisko: API (NestJS, jeden proces z workerem) na Mac mini (Apple Silicon), Postgres 17 i Redis 7 w kontenerach (Testcontainers), limity jak na produkcji. Dane: 500 zadań w projekcie, 300 tys. zdarzeń w dzienniku. Obciążenie generował osobny proces (`scripts/load/run.mjs`), 180 s.

| Krok | Żądania | p50 [ms] | p95 [ms] | p99 [ms] |
| --- | ---: | ---: | ---: | ---: |
| zdarzenia | 1736 | 17,4 | 32,4 | 39,8 |
| lista zadań | 1736 | 25,9 | 58,4 | 83,7 |
| zadanie | 1736 | 18,5 | 46,9 | 61,6 |
| wyszukiwanie | 1736 | 12,3 | 33,8 | 50,2 |
| utworzenie zadania | 353 | 15,3 | 29,8 | 42,1 |
| zmiana statusu | 350 | 13,5 | 31,9 | 54,3 |
| komentarz | 196 | 12,8 | 30,2 | 62,2 |
| **razem** | **7843** (43/s) | **16,9** | **45,6** | **64,6** |

Błędy: 0. **Próg p95 < 200 ms spełniony z dużym zapasem.**

Pierwszy przebieg ujawnił problem: wspólny limit 600 żądań/min na IP i endpoint obejmował też agentów, więc 25 agentów z jednego hosta dostawało 429. Poprawka: osobny limit dla żądań z kluczem API (`AGENT_IP_RATE_LIMIT`, domyślnie 3000/min), limity per klucz bez zmian.

## Jak powtórzyć

Lokalnie, w izolowanej bazie (bez dotykania danych dev):

```bash
PERF=1 PERF_SECONDS=180 pnpm --filter @ap/api exec vitest run test/perf.test.ts
```

Na środowisku testowym (staging) z k6, docelowo przed każdym większym wydaniem:

```bash
BASE_URL=https://staging.example.com ADMIN_EMAIL=… ADMIN_PASSWORD=… node scripts/load/seed.mjs
k6 run -e BASE_URL=https://staging.example.com scripts/load/agents.k6.js
```

`seed.mjs` tworzy projekt LOAD, 300 zadań i 25 agentów „Load 01–25” (klucze w `scripts/load/keys.json`, plik w `.gitignore`). Progi k6: `p(95)<200`, błędy < 1%. Po teście usuń agentów i projekt LOAD w panelu.

Pomiar lokalny nie zastępuje pomiaru na docelowym serwerze. Wynik k6 ze stagingu wpisz poniżej.

| Data | Środowisko | Agenci | p95 [ms] | Błędy | Uwagi |
| --- | --- | ---: | ---: | ---: | --- |
| 2026-12-09 | lokalnie, runner Node | 25 | 45,6 | 0% | przed wydaniem |
