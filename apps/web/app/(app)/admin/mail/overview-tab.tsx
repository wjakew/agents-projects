'use client';

import { MAIL_PRESET_INFO, type MailDnsDto } from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Callout, Lozenge, plural, SummaryList } from '@/components/ui';
import { api } from '@/lib/api';
import { Loading, Panel, useOverview, when } from './shared';

const DNS_HELP: Record<'spf' | 'dkim' | 'dmarc', string> = {
  spf: 'Dodaj rekord TXT z include dostawcy (Brevo: include:spf.brevo.com).',
  dkim: 'Dodaj rekordy DKIM z panelu dostawcy (Brevo: Senders, Domains & Dedicated IPs → Domains).',
  dmarc: 'Dodaj rekord TXT _dmarc z wartością v=DMARC1; p=none',
};

/** Stan poczty: dostawca, zużycie limitu dziennego, ostatnie 7 dni i rekordy DNS domeny nadawcy. */
export function MailOverview() {
  const q = useOverview();
  const dns = useQuery({
    queryKey: ['mail-dns'],
    queryFn: () => api<MailDnsDto>('/admin/mail/dns'),
    staleTime: 5 * 60_000,
  });
  if (!q.data) return <Loading error={q.error} />;
  const { settings: s, sentToday, last7Days, suppressions } = q.data;
  const name = s.preset === 'env' ? 'Serwer z konfiguracji (.env)' : MAIL_PRESET_INFO[s.preset].label;
  const pct = s.dailyLimit ? Math.min(100, (sentToday / s.dailyLimit) * 100) : 0;
  const missing = dns.data
    ? (['spf', 'dkim', 'dmarc'] as const).filter((k) => dns.data[k] === 'missing')
    : [];

  return (
    <div className="grid gap-4">
      {s.preset === 'env' ? (
        <Callout tone="blue" title="Wybierz dostawcę poczty">
          Wiadomości idą przez serwer SMTP z pliku .env. Ustaw dostawcę w panelu, żeby wysyłać do prawdziwych
          skrzynek: Brevo w darmowym planie wysyła 300 wiadomości dziennie.{' '}
          <Link className="text-blue hover:underline" href="/admin/mail/provider">
            Ustaw dostawcę
          </Link>
        </Callout>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <Panel
          title="Dostawca"
          aside={
            s.lastError ? (
              <Lozenge tone="red">Błąd</Lozenge>
            ) : s.lastTestOk ? (
              <Lozenge tone="green">Działa</Lozenge>
            ) : (
              <Lozenge tone="grey">Nie testowano</Lozenge>
            )
          }
        >
          <p className="mb-3 text-xl font-semibold">{name}</p>
          <SummaryList
            items={[
              ['Nadawca', `${s.fromName} <${s.fromAddress}>`],
              [
                'Ostatni test',
                s.lastTestAt ? `${when(s.lastTestAt)}, ${s.lastTestOk ? 'udany' : 'nieudany'}` : '—',
              ],
              [
                'Domena',
                dns.data ? (
                  <span key="dns" className="flex flex-wrap gap-1">
                    {(['spf', 'dkim', 'dmarc'] as const).map((k) => (
                      <Lozenge
                        key={k}
                        tone={dns.data[k] === 'ok' ? 'green' : dns.data[k] === 'missing' ? 'amber' : 'grey'}
                      >
                        {dns.data[k] === 'ok' ? k : dns.data[k] === 'missing' ? `${k} brak` : `${k} ?`}
                      </Lozenge>
                    ))}
                  </span>
                ) : (
                  'sprawdzanie…'
                ),
              ],
            ]}
          />
          {s.lastError ? <p className="mt-3 text-[13px] text-red">{s.lastError}</p> : null}
        </Panel>
        <Panel title="Wysłane dziś">
          <p className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
            {sentToday}
            {s.dailyLimit ? (
              <span className="ml-1.5 text-sm font-normal text-sub">z {s.dailyLimit} dziennie</span>
            ) : null}
          </p>
          {s.dailyLimit ? (
            <>
              <div className="my-2 h-2 overflow-hidden rounded bg-soft" aria-hidden>
                <div
                  className={pct >= 90 ? 'h-full bg-amber' : 'h-full bg-blue'}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <p className="text-xs text-sub">
                Przy {Math.floor(s.dailyLimit * 0.9)} e-maile zbiorcze i przypomnienia czekają do północy.
                Zaproszenia i resety haseł wychodzą zawsze.
              </p>
            </>
          ) : (
            <p className="text-xs text-sub">Bez limitu dziennego po stronie aplikacji.</p>
          )}
        </Panel>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <Panel title="Ostatnie 7 dni">
          <SummaryList
            items={[
              ['Wysłano', String(last7Days.sent)],
              [
                'Nie doszło',
                last7Days.problems ? (
                  <Link key="p" className="text-blue hover:underline" href="/admin/mail/log?filter=problem">
                    {plural(last7Days.problems, ['wiadomość', 'wiadomości', 'wiadomości'])}
                  </Link>
                ) : (
                  '0'
                ),
              ],
              ['W kolejce', String(last7Days.queued)],
              ['Zablokowane adresy', String(suppressions)],
            ]}
          />
        </Panel>
        <Panel title="Do zrobienia">
          {missing.length ? (
            <ul className="grid gap-2 text-[13px]">
              {missing.map((k) => (
                <li key={k} className="rounded-[3px] bg-amberbg px-3 py-2">
                  Brak rekordu {k.toUpperCase()} dla {dns.data?.domain}. {DNS_HELP[k]}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[13px] text-sub">
              {!dns.data
                ? 'Sprawdzanie rekordów DNS…'
                : (['spf', 'dkim', 'dmarc'] as const).every((k) => dns.data[k] === 'unknown')
                  ? `Nie udało się sprawdzić DNS domeny ${dns.data.domain || 'nadawcy'}. Ustaw adres nadawcy w prawdziwej domenie.`
                  : 'Nic do poprawienia w DNS domeny nadawcy.'}
            </p>
          )}
        </Panel>
      </div>
    </div>
  );
}
