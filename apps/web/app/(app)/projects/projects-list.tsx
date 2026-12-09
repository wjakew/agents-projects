'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import {
  Alert,
  Button,
  EmptyState,
  Field,
  Input,
  Lozenge,
  Modal,
  PageHeader,
  Spinner,
} from '@/components/ui';
import { Person, PersonAvatar, PrincipalSelect, useCanWrite, useMe } from '@/components/work';
import { ApiError } from '@/lib/api';
import { useCreateProject, useProjects } from '@/lib/queries';

/** Propozycja klucza z nazwy: inicjały albo pierwsze litery, bez polskich znaków. */
export function suggestKey(name: string): string {
  const words = name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/gi, 'l')
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return '';
  const k = words.length > 1 ? words.map((w) => w[0]).join('') : words[0]!.slice(0, 4);
  const clean = k.replace(/^[0-9]+/, '').slice(0, 6);
  return clean.length >= 2 ? clean : (words[0] ?? '').replace(/^[0-9]+/, '').slice(0, 3);
}

function CreateProjectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const me = useMe();
  const router = useRouter();
  const create = useCreateProject();
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [keyTouched, setKeyTouched] = useState(false);
  const [leadId, setLeadId] = useState<string | null>(me.id);
  const [description, setDescription] = useState('');
  const err = create.error instanceof ApiError ? create.error : null;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    create.mutate(
      { name, key, leadId, description },
      {
        onSuccess: (p) => {
          onClose();
          setName('');
          setKey('');
          setKeyTouched(false);
          setDescription('');
          router.push(`/projects/${p.key}`);
        },
      },
    );
  };
  return (
    <Modal
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          create.reset();
          onClose();
        }
      }}
      title="Utwórz projekt"
      footer={
        <>
          <Button variant="subtle" onClick={onClose}>
            Anuluj
          </Button>
          <Button variant="primary" type="submit" form="create-project" busy={create.isPending}>
            Utwórz projekt
          </Button>
        </>
      }
    >
      <form id="create-project" onSubmit={submit} noValidate>
        {err && !Object.keys(err.fieldErrors).length ? <Alert>{err.message}</Alert> : null}
        <Field label="Nazwa *" error={err?.fieldErrors.name}>
          {(id, d) => (
            <Input
              id={id}
              autoFocus
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (!keyTouched) setKey(suggestKey(e.target.value));
              }}
              aria-invalid={!!err?.fieldErrors.name}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field
          label="Klucz *"
          error={err?.fieldErrors.key}
          hint="Prefiks zadań, np. WEB → WEB-12. Nie da się go później zmienić."
        >
          {(id, d) => (
            <Input
              id={id}
              value={key}
              maxLength={10}
              onChange={(e) => {
                setKeyTouched(true);
                setKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
              }}
              className="font-mono uppercase"
              aria-invalid={!!err?.fieldErrors.key}
              aria-describedby={d}
            />
          )}
        </Field>
        <Field label="Lider projektu">
          {(id) => (
            <span id={id}>
              <PrincipalSelect
                value={leadId}
                onChange={setLeadId}
                label="Lider projektu"
                emptyLabel="Bez lidera"
                className="h-10 w-full rounded-[3px] border-2 border-line bg-bg px-2 text-base"
              />
            </span>
          )}
        </Field>
        <Field label="Opis" hint="Obsługuje markdown.">
          {(id, d) => (
            <textarea
              id={id}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              aria-describedby={d}
              className="w-full rounded-[3px] border-2 border-line bg-bg p-2 text-base outline-none focus:border-blue"
            />
          )}
        </Field>
      </form>
    </Modal>
  );
}

const th = 'border-b-2 border-line px-2 py-2 text-left text-xs font-semibold whitespace-nowrap text-sub';
const td = 'border-b border-line px-2 py-2.5 align-middle';

export function ProjectsList() {
  const canWrite = useCanWrite();
  const router = useRouter();
  const [archived, setArchived] = useState(false);
  const [creating, setCreating] = useState(false);
  const projects = useProjects();
  const list = projects.data?.filter((p) => (archived ? p.status === 'archived' : p.status === 'active'));
  return (
    <>
      <PageHeader
        crumb="Projekty"
        title="Projekty"
        actions={
          canWrite ? (
            <Button variant="primary" onClick={() => setCreating(true)}>
              + Utwórz projekt
            </Button>
          ) : null
        }
      />
      <div className="mb-3 flex gap-1" role="tablist" aria-label="Status projektów">
        {[
          [false, 'Aktywne'],
          [true, 'Zarchiwizowane'],
        ].map(([v, l]) => (
          <button
            key={String(v)}
            type="button"
            role="tab"
            aria-selected={archived === v}
            onClick={() => setArchived(v as boolean)}
            className={`h-8 cursor-pointer rounded-[3px] px-3 font-medium ${archived === v ? 'bg-bluebg text-blue' : 'text-sub hover:bg-hover'}`}
          >
            {l as string}
          </button>
        ))}
      </div>
      {projects.isPending ? (
        <p className="flex items-center gap-2 text-sub">
          <Spinner /> Ładowanie…
        </p>
      ) : projects.error ? (
        <Alert>{projects.error.message}</Alert>
      ) : !list?.length ? (
        <EmptyState title={archived ? 'Brak zarchiwizowanych projektów' : 'Nie ma jeszcze projektów'}>
          {archived
            ? 'Zarchiwizowane projekty pojawią się tutaj.'
            : 'Utwórz pierwszy projekt, żeby zebrać w nim zadania, notatki i pliki.'}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className={th}>Klucz</th>
                <th className={th}>Nazwa</th>
                <th className={th}>Lider</th>
                <th className={`${th} text-right`}>Zadania</th>
                <th className={th}>Postęp</th>
                <th className={`${th} text-right`}>Notatki</th>
                <th className={th}>Członkowie</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => {
                const pct = p.stats.tasks ? Math.round((p.stats.done / p.stats.tasks) * 100) : 0;
                return (
                  <tr
                    key={p.key}
                    className="cursor-pointer hover:bg-soft"
                    onClick={() => router.push(`/projects/${p.key}`)}
                  >
                    <td className={td}>
                      <Link
                        href={`/projects/${p.key}`}
                        className="flex items-center gap-2 font-semibold"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="grid size-6 place-items-center rounded-[3px] bg-blue text-[11px] text-on-accent">
                          {p.key[0]}
                        </span>
                        {p.key}
                      </Link>
                    </td>
                    <td className={td}>
                      <div className="font-semibold">{p.name}</div>
                      {p.status === 'archived' ? <Lozenge>Zarchiwizowany</Lozenge> : null}
                    </td>
                    <td className={td}>
                      <Person p={p.lead} />
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{p.stats.tasks}</td>
                    <td className={td}>
                      <div className="flex items-center gap-2">
                        <div
                          className="h-1.5 w-28 overflow-hidden rounded bg-soft"
                          role="img"
                          aria-label={`Ukończono ${pct}%`}
                        >
                          <div className="h-full bg-green" style={{ width: `${pct}%` }} />
                        </div>
                        <span className="text-xs text-sub tabular-nums">{pct}%</span>
                      </div>
                    </td>
                    <td className={`${td} text-right tabular-nums`}>{p.stats.notes}</td>
                    <td className={td}>
                      <div className="flex">
                        {p.members.slice(0, 6).map((m) => (
                          <span key={m.id} className="-ml-1 rounded-full border-2 border-bg first:ml-0">
                            <PersonAvatar p={m} size={24} />
                          </span>
                        ))}
                        {p.members.length > 6 ? (
                          <span className="ml-1 text-xs text-sub">+{p.members.length - 6}</span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <CreateProjectDialog open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
