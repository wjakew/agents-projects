'use client';

import {
  fillTemplate,
  MAIL_LIMITS,
  MAIL_TEMPLATE_KINDS,
  MAIL_TEMPLATES,
  type MailSettingsDto,
  type MailTemplateKind,
  type MailTemplatesDto,
} from '@ap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { Alert, Button, Field, Input, Lozenge } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import { Loading, OVERVIEW } from './shared';

const KEY = ['mail-templates'];
const area =
  'w-full rounded-[3px] border-2 border-line bg-bg px-2 py-1.5 text-base outline-none focus:border-blue aria-[invalid=true]:border-red';

/** Szablony: temat i tekst nad przyciskiem dla każdej wiadomości, wspólna stopka, podgląd na żywo. */
export function MailTemplates() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => api<MailTemplatesDto>('/admin/mail/templates') });
  const [kind, setKind] = useState<MailTemplateKind>('invite');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [footer, setFooter] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const current = q.data?.templates.find((t) => t.kind === kind);
  const curSubject = current?.subject;
  const curBody = current?.body;
  // Po zmianie wiadomości albo zapisie: pola z serwera (odświeżenie w tle nie kasuje edycji, jeśli treść ta sama).
  useEffect(() => {
    if (curSubject === undefined || curBody === undefined) return;
    setSubject(curSubject);
    setBody(curBody);
  }, [curSubject, curBody]);
  useEffect(() => {
    if (q.data && footer === null) setFooter(q.data.footer ?? '');
  }, [q.data, footer]);

  const save = useMutation({
    mutationFn: async () => {
      if ((footer ?? '') !== (q.data?.footer ?? ''))
        await api<MailSettingsDto>('/admin/mail/settings', {
          method: 'PUT',
          body: { footer: footer || null },
        });
      return api<MailTemplatesDto>(`/admin/mail/templates/${kind}`, {
        method: 'PUT',
        body: { subject, body },
      });
    },
    onSuccess: (t) => {
      qc.setQueryData(KEY, t);
      void qc.invalidateQueries({ queryKey: OVERVIEW });
      setSaved(true);
    },
  });
  const reset = useMutation({
    mutationFn: () => api<MailTemplatesDto>(`/admin/mail/templates/${kind}`, { method: 'DELETE' }),
    onSuccess: (t) => qc.setQueryData(KEY, t),
  });

  if (!q.data || !current || footer === null) return <Loading error={q.error} />;
  const info = MAIL_TEMPLATES[kind];
  const err = save.error instanceof ApiError ? save.error.fieldErrors : {};
  const v = info.vars;
  const dirty = subject !== current.subject || body !== current.body || footer !== (q.data.footer ?? '');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate();
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={submit}>
        <Field label="Wiadomość">
          {(id) => (
            <select
              id={id}
              value={kind}
              onChange={(e) => {
                setKind(e.target.value as MailTemplateKind);
                setSaved(false);
              }}
              className="h-10 w-full rounded-[3px] border-2 border-line bg-bg px-2 text-base outline-none focus:border-blue"
            >
              {MAIL_TEMPLATE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {MAIL_TEMPLATES[k].label}
                  {q.data.templates.find((t) => t.kind === k)?.custom ? ' (zmieniony)' : ''}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Temat" error={err.subject}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!err.subject}
              maxLength={MAIL_LIMITS.subjectMax}
              value={subject}
              onChange={(e) => {
                setSubject(e.target.value);
                setSaved(false);
              }}
            />
          )}
        </Field>
        <Field label="Treść nad przyciskiem" error={err.body}>
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              aria-invalid={!!err.body}
              rows={4}
              maxLength={MAIL_LIMITS.bodyMax}
              className={area}
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setSaved(false);
              }}
            />
          )}
        </Field>
        <Field label="Stopka wszystkich wiadomości" hint="Np. nazwa i adres firmy. Pusta = bez stopki.">
          {(id, d) => (
            <textarea
              id={id}
              aria-describedby={d}
              rows={2}
              maxLength={MAIL_LIMITS.footerMax}
              className={area}
              value={footer}
              onChange={(e) => {
                setFooter(e.target.value);
                setSaved(false);
              }}
            />
          )}
        </Field>
        <p className="mb-4 text-xs text-sub">
          Zmienne:{' '}
          {Object.keys(v).map((k) => (
            <code key={k} className="mr-1 rounded-[3px] bg-soft px-1 font-mono">{`{{${k}}}`}</code>
          ))}
          . Tytuł, przycisk i link dodaje system; HTML w treści jest wyświetlany jako tekst.
        </p>
        {save.error && !Object.keys(err).length ? <Alert>{save.error.message}</Alert> : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" type="submit" busy={save.isPending} disabled={!dirty}>
            Zapisz
          </Button>
          {current.custom ? (
            <Button variant="subtle" busy={reset.isPending} onClick={() => reset.mutate()}>
              Przywróć domyślne
            </Button>
          ) : null}
          <span aria-live="polite" className="text-[13px] text-green">
            {saved && !dirty ? 'Zapisano.' : ''}
          </span>
        </div>
      </form>

      <div>
        <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-sub">
          Podgląd {current.custom ? <Lozenge tone="blue">Zmieniony</Lozenge> : <Lozenge>Domyślny</Lozenge>}
        </p>
        {/* Podgląd wiadomości zawsze na białym tle, jak w skrzynce odbiorcy. */}
        <div className="rounded-md border border-line bg-white p-4 text-[#172b4d]">
          <p className="mb-3 border-b border-[#dfe1e6] pb-2 text-xs text-[#626f86]">
            Temat: {fillTemplate(subject, v) || '—'}
          </p>
          <h3 className="mb-2 text-lg font-semibold">{fillTemplate(info.title, v)}</h3>
          <p className="text-sm whitespace-pre-line">{fillTemplate(body, v)}</p>
          {kind === 'digest' ? (
            <p className="mt-2 text-sm">
              <span className="text-[#0c66e4]">
                Anna Nowak przypisał(a) Ci zadanie: T-12 Przygotuj raport
              </span>
            </p>
          ) : null}
          <span className="mt-3 inline-block rounded-[3px] bg-[#0c66e4] px-3.5 py-2 text-sm text-white">
            {fillTemplate(info.cta, v)}
          </span>
          {footer ? (
            <p className="mt-4 border-t border-[#dfe1e6] pt-2 text-xs whitespace-pre-line text-[#626f86]">
              {footer}
            </p>
          ) : null}
        </div>
        <p className="mt-2 text-xs text-sub">Przykładowe dane w podglądzie.</p>
      </div>
    </div>
  );
}
