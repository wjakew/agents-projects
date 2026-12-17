'use client';

import {
  ASSISTANT_PRICE_HINTS,
  ASSISTANT_PROVIDER_INFO,
  ASSISTANT_PROVIDERS,
  type AssistantModelsDto,
  type AssistantProvider,
  type AssistantSettingsDto,
  type AssistantTestResultDto,
} from '@ap/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Callout, cx, Field, Input, Lozenge } from '@/components/ui';
import { ago } from '@/components/work';
import { ApiError, api } from '@/lib/api';
import { Loading, Panel, SETTINGS, Toggle, toInput, useAdminSettings, useSaveSettings } from './shared';

type Form = {
  enabled: boolean;
  provider: AssistantProvider;
  model: string;
  baseUrl: string;
  apiKey: string;
  clearApiKey: boolean;
  displayName: string;
  instructions: string;
  priceInputUsd: string;
  priceOutputUsd: string;
  priceCachedUsd: string;
};

const toForm = (s: AssistantSettingsDto): Form => ({
  enabled: s.enabled,
  provider: s.provider,
  model: s.model,
  baseUrl: s.baseUrl ?? '',
  apiKey: '',
  clearApiKey: false,
  displayName: s.displayName,
  instructions: s.instructions,
  priceInputUsd: String(s.priceInputUsd),
  priceOutputUsd: String(s.priceOutputUsd),
  priceCachedUsd: String(s.priceCachedUsd),
});

const toNumber = (v: string) => Number(v.replace(',', '.'));

/** Dostawca modelu: klucz API (zaszyfrowany), model, adres, nazwa agenta, instrukcje, ceny i test połączenia. */
export function AssistantProviderTab() {
  const q = useAdminSettings();
  const qc = useQueryClient();
  const save = useSaveSettings();
  const [f, setF] = useState<Form | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (q.data && !f) setF(toForm(q.data));
  }, [q.data, f]);

  const connection = (x: Form) => ({
    provider: x.provider,
    model: x.model.trim() || 'test',
    baseUrl: x.baseUrl.trim() || null,
    ...(x.apiKey.trim() ? { apiKey: x.apiKey.trim() } : {}),
  });
  const test = useMutation({
    mutationFn: (x: Form) => api<AssistantTestResultDto>('/admin/assistant/test', { body: connection(x) }),
    onSettled: () => qc.invalidateQueries({ queryKey: SETTINGS }),
  });
  const models = useMutation({
    mutationFn: (x: Form) => api<AssistantModelsDto>('/admin/assistant/models', { body: connection(x) }),
  });

  if (!q.data || !f) return <Loading error={q.error} />;
  const s = q.data;
  const err = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const change = (patch: Partial<Form>) => {
    setSaved(false);
    setF({ ...f, ...patch });
  };
  const pick = (provider: AssistantProvider) => {
    if (provider === f.provider) return;
    const info = ASSISTANT_PROVIDER_INFO[provider];
    const price = ASSISTANT_PRICE_HINTS[info.model];
    models.reset();
    test.reset();
    change({
      provider,
      model: info.model,
      baseUrl: '',
      ...(price
        ? {
            priceInputUsd: String(price[0]),
            priceOutputUsd: String(price[1]),
            priceCachedUsd: String(price[2]),
          }
        : {}),
    });
  };
  const pickModel = (model: string) => {
    const price = ASSISTANT_PRICE_HINTS[model];
    change({
      model,
      ...(price
        ? {
            priceInputUsd: String(price[0]),
            priceOutputUsd: String(price[1]),
            priceCachedUsd: String(price[2]),
          }
        : {}),
    });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate(
      {
        ...toInput(s),
        enabled: f.enabled,
        provider: f.provider,
        model: f.model.trim(),
        baseUrl: f.baseUrl.trim() || null,
        ...(f.apiKey.trim() ? { apiKey: f.apiKey.trim() } : {}),
        clearApiKey: f.clearApiKey || undefined,
        displayName: f.displayName.trim(),
        instructions: f.instructions,
        priceInputUsd: toNumber(f.priceInputUsd),
        priceOutputUsd: toNumber(f.priceOutputUsd),
        priceCachedUsd: toNumber(f.priceCachedUsd),
      },
      {
        onSuccess: (n) => {
          setF(toForm(n));
          setSaved(true);
        },
      },
    );
  };
  const info = ASSISTANT_PROVIDER_INFO[f.provider];
  const providerChanged = f.provider !== s.provider;
  const keyOk = (s.apiKeySet && !providerChanged && !f.clearApiKey) || f.apiKey.trim().length > 0;
  const dirty = JSON.stringify(f) !== JSON.stringify(toForm(s));
  const t = test.data;

  return (
    <form onSubmit={submit} className="w-full">
      <Panel title="Stan" className="mb-5">
        <Toggle
          checked={f.enabled}
          onChange={(enabled) => change({ enabled })}
          label="Agent AI włączony"
          hint="Po włączeniu użytkownicy z dostępem zobaczą zakładkę Agent, a wzmianki @nazwa uruchomią agenta."
        />
        {f.enabled && !keyOk && f.provider !== 'compatible' ? (
          <Callout tone="amber" title="Brak klucza API">
            Agent nie odpowie, dopóki nie zapiszesz klucza do dostawcy {info.label}.
          </Callout>
        ) : null}
      </Panel>

      <fieldset className="mb-5">
        <legend className="mb-1.5 text-xs font-semibold text-sub">Dostawca</legend>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
          {ASSISTANT_PROVIDERS.map((p) => {
            const i = ASSISTANT_PROVIDER_INFO[p];
            const on = f.provider === p;
            return (
              <label
                key={p}
                className={cx(
                  'cursor-pointer rounded-lg border px-3 py-2.5 transition',
                  on
                    ? 'border-blue bg-bluebg shadow-[inset_0_0_0_1px_var(--blue)]'
                    : 'border-line hover:border-sub/50 hover:bg-soft',
                )}
              >
                <input
                  type="radio"
                  name="provider"
                  className="sr-only"
                  checked={on}
                  onChange={() => pick(p)}
                />
                <span className="block text-sm font-medium">{i.label}</span>
                <span className="block text-xs text-sub">{i.hint}</span>
              </label>
            );
          })}
        </div>
      </fieldset>

      {save.error && !Object.keys(err).length ? <Alert>{save.error.message}</Alert> : null}

      <div className="grid gap-x-6 md:grid-cols-2">
        <div>
          <Field
            label="Klucz API"
            hint={
              s.apiKeySet && !providerChanged
                ? `Zapisany zaszyfrowany (${s.apiKeyHint ?? '…'}). Zostaw puste, żeby nie zmieniać.`
                : providerChanged && s.apiKeySet
                  ? 'Zmiana dostawcy usuwa zapisany klucz. Wpisz klucz nowego dostawcy.'
                  : f.provider === 'compatible'
                    ? 'Opcjonalny (np. Ollama działa bez klucza). Zapisany zaszyfrowany.'
                    : 'Zapisany zaszyfrowany; nie wraca do przeglądarki.'
            }
            error={err.apiKey}
          >
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                type="password"
                value={f.apiKey}
                onChange={(e) => change({ apiKey: e.target.value, clearApiKey: false })}
                placeholder={s.apiKeySet && !providerChanged ? '••••••••••' : ''}
                autoComplete="new-password"
              />
            )}
          </Field>
          {s.apiKeySet && !providerChanged ? (
            <label className="-mt-2 mb-4 flex items-center gap-2 text-[13px] text-sub">
              <input
                type="checkbox"
                checked={f.clearApiKey}
                onChange={(e) => change({ clearApiKey: e.target.checked, apiKey: '' })}
              />
              Usuń zapisany klucz
            </label>
          ) : null}
          <Field label="Model" error={err.model}>
            {(id, d) => (
              <div className="flex gap-2">
                <Input
                  id={id}
                  aria-describedby={d}
                  aria-invalid={!!err.model}
                  value={f.model}
                  onChange={(e) => pickModel(e.target.value)}
                  placeholder={info.model || 'np. gpt-5'}
                  list="assistant-models"
                  autoComplete="off"
                />
                <Button
                  className="h-10 shrink-0"
                  busy={models.isPending}
                  disabled={!keyOk && f.provider !== 'compatible'}
                  onClick={() => models.mutate(f)}
                >
                  Pobierz listę
                </Button>
                <datalist id="assistant-models">
                  {(models.data?.models ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </datalist>
              </div>
            )}
          </Field>
          {models.data ? (
            <p className="-mt-2 mb-4 text-xs text-sub">
              Modele u dostawcy: {models.data.models.length}. Wpisz albo wybierz z podpowiedzi.
            </p>
          ) : models.error ? (
            <p className="-mt-2 mb-4 text-xs text-red">{models.error.message}</p>
          ) : null}
          <Field
            label="Adres API"
            hint={
              f.provider === 'compatible'
                ? 'Adres serwera zgodnego z OpenAI, np. OpenRouter albo Ollama w Twojej sieci.'
                : `Puste = domyślny (${info.baseUrl}).`
            }
            error={err.baseUrl}
          >
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!err.baseUrl}
                value={f.baseUrl}
                onChange={(e) => change({ baseUrl: e.target.value })}
                placeholder={info.baseUrl}
                autoComplete="off"
                inputMode="url"
              />
            )}
          </Field>
        </div>
        <div>
          <Field
            label="Nazwa agenta"
            hint="Pod tą nazwą agent pisze komentarze i wiadomości; ludzie wzywają go przez @nazwa."
            error={err.displayName}
          >
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!err.displayName}
                value={f.displayName}
                onChange={(e) => change({ displayName: e.target.value })}
              />
            )}
          </Field>
          <Field
            label="Dodatkowe instrukcje"
            hint="Dopisywane do instrukcji systemowych, np. styl odpowiedzi albo zasady zespołu."
            error={err.instructions}
          >
            {(id, d) => (
              <textarea
                id={id}
                aria-describedby={d}
                rows={5}
                value={f.instructions}
                onChange={(e) => change({ instructions: e.target.value })}
                className="w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 text-base outline-none focus:border-blue"
                maxLength={4000}
              />
            )}
          </Field>
        </div>
      </div>

      <Panel title="Ceny modelu" className="mb-5">
        <p className="mb-3 text-[13px] text-sub">
          USD za milion tokenów. Na ich podstawie liczymy koszt zapytań i budżet miesięczny.
          {ASSISTANT_PRICE_HINTS[f.model] ? ' Wartości uzupełniliśmy z cennika dostawcy.' : ''}
        </p>
        <div className="grid grid-cols-3 gap-x-3 max-sm:grid-cols-1">
          {(
            [
              ['priceInputUsd', 'Wejście'],
              ['priceOutputUsd', 'Wyjście'],
              ['priceCachedUsd', 'Odczyt z cache'],
            ] as const
          ).map(([k, label]) => (
            <Field key={k} label={label} error={err[k]}>
              {(id, d) => (
                <Input
                  id={id}
                  aria-describedby={d}
                  aria-invalid={!!err[k]}
                  inputMode="decimal"
                  value={f[k]}
                  onChange={(e) => change({ [k]: e.target.value })}
                />
              )}
            </Field>
          ))}
        </div>
      </Panel>

      <Panel
        title="Test połączenia"
        className="mb-5"
        aside={
          <Button busy={test.isPending} onClick={() => test.mutate(f)} disabled={!f.model.trim()}>
            Testuj
          </Button>
        }
      >
        {t ? (
          <div className="flex flex-wrap items-center gap-2" role="status">
            <Lozenge tone={t.ok ? 'green' : 'red'}>{t.ok ? 'działa' : 'błąd'}</Lozenge>
            <span className="text-[13px]">
              {t.message}
              {t.ok ? ` · ${t.model} · ${t.latencyMs} ms` : ''}
            </span>
          </div>
        ) : test.error ? (
          <Alert>{test.error.message}</Alert>
        ) : s.lastTestAt ? (
          <p className="text-[13px] text-sub">
            Ostatni test {ago(s.lastTestAt)}:{' '}
            {s.lastTestOk ? (
              <span className="text-green">działa</span>
            ) : (
              <span className="text-red">{s.lastError ?? 'błąd'}</span>
            )}
          </p>
        ) : (
          <p className="text-[13px] text-sub">
            Wysyła krótkie zapytanie z wpisanymi danymi, także przed zapisem. Kosztuje kilkadziesiąt tokenów.
          </p>
        )}
      </Panel>

      <div className="flex items-center gap-3">
        <Button type="submit" variant="primary" busy={save.isPending} disabled={!dirty}>
          Zapisz
        </Button>
        {dirty ? (
          <Button variant="subtle" onClick={() => setF(toForm(s))}>
            Odrzuć zmiany
          </Button>
        ) : saved ? (
          <span className="text-[13px] text-green" role="status">
            Zapisano
          </span>
        ) : null}
      </div>
    </form>
  );
}
