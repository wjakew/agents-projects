'use client';

import {
  CHANGE_REQUEST_STATUS_LABELS,
  type ChangeRequestDto,
  type DiagramProposalPreviewDto,
  objectHref,
} from '@ap/shared';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Alert, Button, cx, EmptyState, Lozenge, PageHeader, Spinner } from '@/components/ui';
import { ago, Person } from '@/components/work';
import { api } from '@/lib/api';
import { useDecideProposal, useProposals } from '@/lib/collab';
import { useIsDark } from '@/lib/diagrams';

const TABS = [
  ['pending', 'Oczekujące'],
  ['accepted', 'Zaakceptowane'],
  ['rejected', 'Odrzucone'],
  ['failed', 'Nieudane'],
  ['all', 'Wszystkie'],
] as const;
type Tab = (typeof TABS)[number][0];

const ACTION: Record<ChangeRequestDto['action'], string> = {
  create: 'Utworzenie',
  update: 'Zmiana',
  delete: 'Przeniesienie do kosza',
};
const STATUS_TONE = { pending: 'amber', accepted: 'green', rejected: 'grey', failed: 'red' } as const;

function Value({ v }: { v: string | null }) {
  if (v === null || v === '') return <span className="text-sub italic">brak</span>;
  return (
    <span className="break-words whitespace-pre-wrap">{v.length > 400 ? `${v.slice(0, 400)}…` : v}</span>
  );
}

/** Podgląd propozycji zmiany diagramu: stan po zmianie na bieżącej wersji z obrysami różnic. */
function DiagramProposalPreview({ cr }: { cr: ChangeRequestDto }) {
  const dark = useIsDark();
  const theme = dark ? 'dark' : 'light';
  const q = useQuery({
    queryKey: ['proposals', 'preview', cr.id, theme],
    queryFn: () => api<DiagramProposalPreviewDto>(`/proposals/${cr.id}/preview?theme=${theme}`),
  });
  if (q.isPending)
    return (
      <p className="mb-3 flex items-center gap-2 text-[13px] text-sub">
        <Spinner /> Przygotowuję podgląd…
      </p>
    );
  if (q.error) return <p className="mb-3 text-[13px] text-sub">Podgląd niedostępny: {q.error.message}</p>;
  const p = q.data;
  return (
    <figure className="mb-3">
      <div className="grid max-h-[360px] place-items-center overflow-hidden rounded-md border border-line bg-bg p-2">
        {/* biome-ignore lint/performance/noImgElement: SVG z API, bez optymalizacji Next.js */}
        <img
          alt={`Podgląd zmian: ${p.summary}`}
          className="max-h-[340px] max-w-full"
          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(p.svg)}`}
        />
      </div>
      <figcaption className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-sub">
        <span className="font-medium text-ink">{p.summary}</span>
        {[
          ['var(--green)', 'dodane'],
          ['var(--amber)', 'zmienione'],
          ['var(--red)', 'usunięte'],
        ].map(([c, l]) => (
          <span key={l} className="inline-flex items-center gap-1">
            <i className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: c }} aria-hidden />
            {l}
          </span>
        ))}
        {p.baseVersion && p.currentVersion ? (
          <span>
            bazuje na v{p.baseVersion}
            {p.baseVersion === p.currentVersion ? ' (aktualna)' : `, aktualna v${p.currentVersion}`}
          </span>
        ) : null}
      </figcaption>
      {p.error ? (
        <div className="mt-2">
          <Alert>Na bieżącej wersji tej zmiany nie da się zastosować: {p.error}</Alert>
        </div>
      ) : null}
    </figure>
  );
}

function ProposalCard({ cr }: { cr: ChangeRequestDto }) {
  const decide = useDecideProposal();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const href = cr.objectKey ? objectHref(cr.objectType, cr.resultKey ?? cr.objectKey) : null;
  return (
    <li className="rounded-md border border-line">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-2.5 max-md:px-3">
        <Person p={cr.agent} size={22} />
        <span className="text-[13px] text-sub">{ago(cr.createdAt)}</span>
        <span className="flex-1" />
        <Lozenge tone={STATUS_TONE[cr.status]}>{CHANGE_REQUEST_STATUS_LABELS[cr.status]}</Lozenge>
      </div>
      <div className="px-4 py-3 max-md:px-3">
        <h2 className="mb-1 font-semibold">
          {ACTION[cr.action]}: {cr.summary}
        </h2>
        <p className="mb-3 text-[13px] text-sub">
          {href ? (
            <Link href={href} className="font-mono text-blue hover:underline">
              {cr.resultKey ?? cr.objectKey}
            </Link>
          ) : (
            'Nowy obiekt'
          )}
          {cr.project ? ` · ${cr.project.name}` : ''}
        </p>
        {cr.stale && cr.status === 'pending' ? (
          <Alert tone="amber">
            Obiekt zmienił się od czasu propozycji. Sprawdź wartości „przed” — akceptacja nadpisze nowsze
            zmiany.
          </Alert>
        ) : null}
        {cr.objectType === 'diagram' && cr.status === 'pending' ? <DiagramProposalPreview cr={cr} /> : null}
        {cr.changes.length ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-[13px]">
              <thead className="max-md:hidden">
                <tr className="text-left text-xs text-sub">
                  <th className="w-32 border-b border-line py-1.5 pr-3 font-semibold">Pole</th>
                  <th className="border-b border-line py-1.5 pr-3 font-semibold">Przed</th>
                  <th className="border-b border-line py-1.5 font-semibold">Po</th>
                </tr>
              </thead>
              <tbody>
                {cr.changes.map((c) => (
                  <tr
                    key={c.field}
                    className="align-top max-md:mb-2 max-md:block max-md:rounded-md max-md:bg-side max-md:px-3 max-md:py-2"
                  >
                    <th
                      scope="row"
                      className="border-b border-line py-1.5 pr-3 text-left font-medium max-md:block max-md:border-0 max-md:p-0 max-md:text-xs max-md:text-sub"
                    >
                      {c.label}
                    </th>
                    <td className="border-b border-line py-1.5 pr-3 max-md:block max-md:border-0 max-md:p-0 max-md:pt-0.5">
                      <span className="text-xs text-sub md:hidden">Przed: </span>
                      <del className="decoration-red/60">
                        <Value v={c.before} />
                      </del>
                    </td>
                    <td className="border-b border-line py-1.5 max-md:block max-md:border-0 max-md:p-0 max-md:pt-0.5">
                      <span className="text-xs text-sub md:hidden">Po: </span>
                      <ins className="no-underline max-md:font-semibold">
                        <Value v={c.after} />
                      </ins>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {cr.status !== 'pending' ? (
          <p className="mt-3 text-[13px] text-sub">
            {cr.decidedBy ? `${cr.decidedBy.name}, ` : ''}
            {cr.decidedAt ? ago(cr.decidedAt) : ''}
            {cr.reason ? ` · ${cr.reason}` : ''}
          </p>
        ) : null}
        {decide.error ? (
          <div className="mt-3">
            <Alert>{decide.error.message}</Alert>
          </div>
        ) : null}
        {cr.status === 'pending' ? (
          rejecting ? (
            <form
              className="mt-3"
              onSubmit={(e) => {
                e.preventDefault();
                decide.mutate({ id: cr.id, accept: false, reason });
              }}
            >
              <label className="mb-1 block text-xs font-semibold text-sub" htmlFor={`reason-${cr.id}`}>
                Uzasadnienie dla agenta (opcjonalne)
              </label>
              <textarea
                id={`reason-${cr.id}`}
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-[3px] border-2 border-line bg-bg p-2 text-sm outline-none focus:border-blue"
              />
              <div className="mt-2 flex gap-2">
                <Button type="submit" variant="danger" busy={decide.isPending}>
                  Odrzuć propozycję
                </Button>
                <Button variant="subtle" onClick={() => setRejecting(false)}>
                  Anuluj
                </Button>
              </div>
            </form>
          ) : (
            <div className="mt-3 flex gap-2">
              <Button
                variant="primary"
                className="max-md:h-11 max-md:flex-1"
                busy={decide.isPending}
                onClick={() => decide.mutate({ id: cr.id, accept: true })}
              >
                Akceptuj
              </Button>
              <Button className="max-md:h-11 max-md:flex-1" onClick={() => setRejecting(true)}>
                Odrzuć
              </Button>
            </div>
          )
        ) : null}
      </div>
    </li>
  );
}

export function ProposalsView() {
  const [tab, setTab] = useState<Tab>('pending');
  const list = useProposals(tab);
  return (
    <>
      <PageHeader crumb="Tryb draft" title="Propozycje agentów" />
      <p className="mb-4 max-w-2xl text-sub max-md:text-[13px]">
        Agenci w trybie draft nie zmieniają danych od razu: każdą zmianę zgłaszają jako propozycję. Akceptacja
        wykonuje ją w imieniu agenta, odrzucenie wysyła agentowi powiadomienie z uzasadnieniem.
      </p>
      <div
        role="tablist"
        aria-label="Status propozycji"
        className="mb-4 flex gap-1 overflow-x-auto border-b border-line max-md:-mx-4 max-md:px-3"
      >
        {TABS.map(([t, label]) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={cx(
              '-mb-px h-9 cursor-pointer border-b-2 px-3 font-medium whitespace-nowrap max-md:h-11 max-md:shrink-0',
              tab === t ? 'border-blue text-blue' : 'border-transparent text-sub hover:text-ink',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" aria-label={TABS.find(([t]) => t === tab)![1]}>
        {list.isPending ? (
          <p className="flex items-center gap-2 text-sub">
            <Spinner /> Ładowanie…
          </p>
        ) : list.error ? (
          <Alert>{list.error.message}</Alert>
        ) : !list.data.length ? (
          <EmptyState title={tab === 'pending' ? 'Nic nie czeka na decyzję' : 'Brak propozycji'}>
            Tryb draft włączysz w ustawieniach agenta (Administracja → Agenci i klucze API).
          </EmptyState>
        ) : (
          <ul className="flex max-w-4xl flex-col gap-3">
            {list.data.map((cr) => (
              <ProposalCard key={cr.id} cr={cr} />
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
