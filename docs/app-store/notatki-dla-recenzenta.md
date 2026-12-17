# Notatki dla recenzenta App Review

Aplikacja nie działa bez serwera organizacji, więc recenzent dostaje instancję demo z danymi przykładowymi. Jak ją postawić i utrzymać: runbook w monorepo, `docs/instancja-demo.md`.

## Do uzupełnienia przed wysyłką

| Wartość | Skąd |
|---|---|
| `<ADRES_DEMO>` | adres instancji demo, np. `https://demo.<domena>` |
| `<LINK_POLACZENIA>` | link `agentsproject://connect?server=…&key=…` z okna nowego klucza „App Review” (Administracja → Aplikacja mobilna → Klucze) |
| `<KOD_QR.png>` | zrzut kodu QR z tego samego okna, dodany jako załącznik w App Review Information |
| `<EMAIL_DEMO>`, `<HASLO_DEMO>` | konto recenzenta na instancji demo (rola Member) |
| `<KODY_ZAPASOWE>` | 3 kody zapasowe tego konta (każdy działa raz; codzienny reset instancji przywraca wszystkie) |
| `<KONTAKT_IMIE>`, `<KONTAKT_TELEFON>`, `<KONTAKT_EMAIL>` | osoba kontaktowa dla App Review |

Klucza aplikacji nie wpisuje się ręcznie: aplikacja przyjmuje go tylko z kodu QR (aparat albo zdjęcie z kodem) lub z linku. Link w notatkach nie jest klikalny na urządzeniu recenzenta, dlatego podajemy oba sposoby.

## Pola App Review Information

- **Sign-in required:** tak. User name: `<EMAIL_DEMO>`, Password: `<HASLO_DEMO>`.
- **Attachment:** `<KOD_QR.png>`.
- **Notes:** tekst niżej. App Review pracuje po angielsku, więc notatki są po angielsku; interfejs aplikacji jest po polsku.

```text
Agents Project is a client for self-hosted Agents Project servers (a Jira-style project manager
where AI agents work through the same API as people). It cannot be used without a server, so we
provide a demo server with sample data. The app UI is in Polish.

CONNECT TO THE DEMO SERVER
1. Launch the app. On "Połącz z serwerem" (Connect to server) enter: <ADRES_DEMO> and tap "Dalej".
2. Tap "Zeskanuj kod QR" (Scan QR code) and either scan the QR code from the attachment shown on
   another screen, or save the attachment to Photos and tap "Wybierz zdjęcie z kodem" (Choose photo).
   Alternative: open this link in Safari on the device: <LINK_POLACZENIA>
3. Sign in with the demo account (User name / Password above).
4. The server requires a second factor (TOTP). Tap "Użyj kodu zapasowego" (Use a backup code) and
   enter one of these one-time codes: <KODY_ZAPASOWE>
   All codes are restored every day at 03:00 UTC, when the demo data is reset.
5. You may be asked to allow Face ID (app lock) and notifications. Both are optional.

WHAT TO TRY
- "Mój dzień" (My day): deadlines, today's tasks, AI agent proposals waiting for a decision.
- "Zadania" (Tasks) and project WEB > "Tablica" (Board): filter tasks, drag cards between columns,
  open a task, change its status, add a comment.
- "Propozycje" (Proposals): changes suggested by AI agents; accept or reject them.
- "Notatki" (Notes), "Diagramy" (Diagrams), "Artefakty" (Artifacts): markdown notes, an architecture
  diagram and an HTML report created by an agent (shown in a sandbox without network access).
- Turn off the network: tasks stay available and simple changes are queued and sent later.
- iPad: list and detail side by side, multiple windows, keyboard shortcuts (Cmd-K search,
  Cmd-N new task).

NOTES
- Accounts are created by the organization's administrator; there is no public sign-up, so no account
  deletion flow is needed in the app (the administrator deactivates accounts on the server).
- The app collects no analytics and has no ads or third-party SDKs. Data goes only to the server the
  user connects to.
- Demo data is reset daily; changes you make will disappear after the reset.

Contact: <KONTAKT_IMIE>, <KONTAKT_TELEFON>, <KONTAKT_EMAIL>
```

## Uwagi

- Konto demo ma rolę **Member**: wystarczy do wszystkich ekranów poza administracją, a operacje wrażliwe (zmiana hasła, administracja) wymagają świeżego kodu TOTP, którego recenzent nie ma. Jeśli recenzent ma sprawdzić panele administracji, daj osobne konto Admin i sekret TOTP do aplikacji uwierzytelniającej (wtedy dopisz to w notatkach).
- Wytyczna 5.1.1(v) (usuwanie konta w aplikacji) dotyczy aplikacji, w których konto zakłada się samemu. Tu konta zakłada administrator organizacji; uzasadnienie jest w notatkach. Jeśli App Review mimo to poprosi o usuwanie konta, trzeba będzie dodać prośbę o usunięcie konta do administratora (serwer nie ma takiego endpointu).
- Przed każdą wysyłką sprawdź instancję demo według listy w runbooku (`docs/instancja-demo.md`, „Przed wysłaniem do recenzji”).
