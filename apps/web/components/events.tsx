'use client';

import { type EventDto, objectHref } from '@ap/shared';
import Link from 'next/link';
import { usePrincipals } from '@/lib/queries';
import { useOpenTask } from './task-ui';
import { cx } from './ui';

/* Opis zdarzeń z dziennika: wspólny dla strony Aktywność i pulpitu. */

const FIELD_LABELS: Record<string, string> = {
  title: 'tytuł',
  name: 'nazwa',
  description: 'opis',
  body: 'treść',
  priority: 'priorytet',
  dueDate: 'termin',
  projectId: 'projekt',
  leadId: 'lider',
  members: 'członkowie',
  status: 'status',
  pinned: 'przypięcie',
  assigneeId: 'osoba',
};
const OBJECT: Record<EventDto['objectType'], string> = {
  project: 'Projekt',
  task: 'Zadanie',
  note: 'Notatka',
  diagram: 'Diagram',
  artifact: 'Artefakt',
  chat_message: 'Wiadomość w czacie',
  chat_channel: 'Kanał czatu',
};
const RESTORED: Record<EventDto['objectType'], string> = {
  project: 'Projekt przywrócony z kosza',
  task: 'Zadanie przywrócone z kosza',
  note: 'Notatka przywrócona z kosza',
  diagram: 'Diagram przywrócony z kosza',
  artifact: 'Artefakt przywrócony z kosza',
  chat_message: 'Wiadomość w czacie przywrócona',
  chat_channel: 'Kanał czatu przywrócony',
};
const str = (v: unknown) => (typeof v === 'string' ? v : '');
const q = (s: string) => (s ? ` „${s}”` : '');

/** Opis zdarzenia bez czasownika w osobie: nie zgadujemy rodzaju gramatycznego autora. */
export function describeEvent(e: EventDto): string {
  const d = e.data;
  const key = e.objectKey ?? '';
  const changed = Object.keys(d)
    .filter((k) => k in FIELD_LABELS)
    .map((k) => FIELD_LABELS[k]);
  switch (e.type) {
    case 'project.created':
      return `Nowy projekt${q(str(d.name))}`;
    case 'project.updated':
      return changed.length ? `Zmiana w projekcie: ${changed.join(', ')}` : 'Zmiana w projekcie';
    case 'task.created':
      return `Nowe zadanie${q(str(d.title))}`;
    case 'task.status_changed':
      return `Status: ${str(d.statusLabel) || 'zmieniony'}`;
    case 'task.assigned':
      return 'Zmiana osoby przypisanej';
    case 'task.updated':
      return changed.length ? `Edycja: ${changed.join(', ')}` : 'Edycja zadania';
    case 'note.created':
      return `Nowa notatka${q(str(d.title))}`;
    case 'note.updated':
      return changed.length ? `Edycja notatki: ${changed.join(', ')}` : 'Edycja notatki';
    case 'comment.created':
      return `Komentarz${q(str(d.excerpt))}`;
    case 'comment.updated':
      return `Edycja komentarza${q(str(d.excerpt))}`;
    case 'comment.deleted':
      return 'Usunięty komentarz';
    case 'proposal.created':
      return `Propozycja zmiany${q(str(d.summary))}`;
    case 'proposal.accepted':
      return `Zaakceptowana propozycja${q(str(d.summary))}`;
    case 'proposal.rejected':
      return `Odrzucona propozycja${q(str(d.summary))}`;
    case 'proposal.failed':
      return `Nieudana propozycja${q(str(d.summary))}`;
    case 'artifact.created':
      return `Nowy artefakt${q(str(d.title))}`;
    case 'artifact.updated':
      return typeof d.version === 'number' ? `Nowa wersja artefaktu (v${d.version})` : 'Zmiana artefaktu';
    case 'attachment.added':
      return `Dodany plik${q(str(d.fileName))}`;
    case 'chat_message.created':
      return `Wiadomość w czacie${q(str(d.excerpt))}`;
    case 'chat_channel.created':
      return `Nowy kanał czatu${q(str(d.name))}`;
    case 'attachment.deleted':
      return `Plik${q(str(d.fileName))} w koszu`;
    default:
      if (e.type.endsWith('.deleted')) return `${OBJECT[e.objectType]} w koszu${q(str(d.title ?? d.name))}`;
      if (e.type.endsWith('.restored')) return RESTORED[e.objectType];
      return key ? `Zmiana ${key}` : e.type;
  }
}

export function EventObjectLink({ e }: { e: EventDto }) {
  const openTask = useOpenTask();
  const key = e.objectKey;
  if (!key) return null;
  const cls = 'font-mono text-[13px] text-blue hover:underline';
  if (e.type.endsWith('.deleted') && !e.type.startsWith('attachment.'))
    return <span className="font-mono text-[13px] text-sub">{key}</span>;
  if (e.objectType === 'task')
    return (
      <button type="button" className={cx(cls, 'cursor-pointer')} onClick={() => openTask(key)}>
        {key}
      </button>
    );
  return (
    <Link className={cls} href={objectHref(e.objectType, key)}>
      {key}
    </Link>
  );
}

/** „dla Anny Nowak”: zdarzenie zapisane przez Agenta AI w imieniu osoby (ADR-029, data.onBehalfOf). */
export function OnBehalfOf({ e }: { e: EventDto }) {
  const people = usePrincipals();
  const id = e.data.via === 'assistant' && typeof e.data.onBehalfOf === 'string' ? e.data.onBehalfOf : null;
  if (!id) return null;
  const p = people.data?.find((x) => x.id === id);
  return <span className="text-[13px] text-sub"> · na prośbę {p?.name ?? 'użytkownika'}</span>;
}
