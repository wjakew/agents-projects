'use client';

import {
  CHAT_LIMITS,
  type ChatChannelDto,
  createChatChannelSchema,
  updateChatChannelSchema,
} from '@ap/shared';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ApiError } from '@/lib/api';
import { useCreateChannel, useUpdateChannel } from '@/lib/chat';
import { Button, Field, Input, Modal } from '../ui';
import { ChatIcons } from './chat-icons';

type Errors = Partial<Record<'name' | 'topic' | 'form', string>>;

function zodErrors(issues: { path: PropertyKey[]; message: string }[]): Errors {
  const out: Errors = {};
  for (const i of issues) {
    const k = (i.path[0] === 'name' || i.path[0] === 'topic' ? i.path[0] : 'form') as keyof Errors;
    out[k] ??= i.message;
  }
  return out;
}
const apiErrors = (e: unknown): Errors =>
  e instanceof ApiError
    ? { name: e.fieldErrors.name, topic: e.fieldErrors.topic, form: e.message }
    : { form: 'Coś poszło nie tak. Spróbuj ponownie.' };

function TopicField({
  value,
  onChange,
  error,
}: {
  value: string;
  onChange: (v: string) => void;
  error?: string;
}) {
  return (
    <Field label="Opis (opcjonalnie)" error={error} hint="O czym rozmawiacie w tym kanale.">
      {(id, d) => (
        <textarea
          id={id}
          aria-describedby={d}
          aria-invalid={!!error}
          rows={3}
          maxLength={CHAT_LIMITS.topic}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full rounded-[3px] border-2 border-line bg-bg p-2 text-sm outline-none focus:border-blue aria-[invalid=true]:border-red"
        />
      )}
    </Field>
  );
}

/** Nowy kanał: nazwa i opis. Po utworzeniu przechodzimy do kanału. */
export function NewChannelDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const create = useCreateChannel();
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [errors, setErrors] = useState<Errors>({});
  useEffect(() => {
    if (!open) return;
    setName('');
    setTopic('');
    setErrors({});
  }, [open]);
  const submit = () => {
    const parsed = createChatChannelSchema.safeParse({ name, topic });
    if (!parsed.success) return setErrors(zodErrors(parsed.error.issues));
    setErrors({});
    create.mutate(parsed.data, {
      onSuccess: (c) => {
        onOpenChange(false);
        router.push(`/chat/${c.slug}`);
      },
      onError: (e) => setErrors(apiErrors(e)),
    });
  };
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      icon={ChatIcons.hash}
      title="Nowy kanał"
      description="Kanał widzą wszyscy w aplikacji, także agenci z dostępem do czatu."
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button variant="primary" busy={create.isPending} onClick={submit}>
            Utwórz kanał
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label="Nazwa" error={errors.name}>
          {(id, d) => (
            <Input
              id={id}
              aria-describedby={d}
              aria-invalid={!!errors.name}
              placeholder="np. wdrożenia"
              maxLength={CHAT_LIMITS.channelName}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <TopicField value={topic} onChange={setTopic} error={errors.topic} />
        {errors.form && !errors.name && !errors.topic ? (
          <p role="alert" className="text-sm text-red">
            {errors.form}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}

/** Ustawienia kanału (twórca lub administrator): nazwa, opis, archiwizacja. */
export function ChannelSettingsDialog({
  channel,
  open,
  onOpenChange,
}: {
  channel: ChatChannelDto;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const update = useUpdateChannel(channel.slug);
  const [name, setName] = useState(channel.name);
  const [topic, setTopic] = useState(channel.topic);
  const [errors, setErrors] = useState<Errors>({});
  const [confirmArchive, setConfirmArchive] = useState(false);
  useEffect(() => {
    if (!open) return;
    setName(channel.name);
    setTopic(channel.topic);
    setErrors({});
    setConfirmArchive(false);
  }, [open, channel.name, channel.topic]);
  const isWall = channel.kind === 'wall';
  const save = () => {
    const body = { ...(isWall ? {} : { name }), topic };
    const parsed = updateChatChannelSchema.safeParse(body);
    if (!parsed.success) return setErrors(zodErrors(parsed.error.issues));
    update.mutate(parsed.data, {
      onSuccess: (c) => {
        onOpenChange(false);
        if (c.slug !== channel.slug) router.replace(`/chat/${c.slug}`);
      },
      onError: (e) => setErrors(apiErrors(e)),
    });
  };
  const archive = () =>
    update.mutate(
      { archived: !channel.archived },
      {
        onSuccess: (c) => {
          onOpenChange(false);
          if (c.archived) router.push('/chat');
        },
        onError: (e) => setErrors(apiErrors(e)),
      },
    );
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      icon={isWall ? ChatIcons.wall : ChatIcons.hash}
      title={isWall ? 'Ustawienia Tablicy' : `Ustawienia kanału #${channel.name}`}
      footerNote={
        isWall ? null : confirmArchive ? (
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-ink">
              {channel.archived ? 'Przywrócić kanał?' : 'Zarchiwizować? Kanał zniknie z listy.'}
            </span>
            <Button variant={channel.archived ? 'default' : 'danger'} className="h-7" onClick={archive}>
              {channel.archived ? 'Przywróć' : 'Archiwizuj'}
            </Button>
            <Button variant="subtle" className="h-7" onClick={() => setConfirmArchive(false)}>
              Nie
            </Button>
          </span>
        ) : (
          <button
            type="button"
            className="cursor-pointer text-red hover:underline"
            onClick={() => setConfirmArchive(true)}
          >
            {channel.archived ? 'Przywróć z archiwum' : 'Archiwizuj kanał'}
          </button>
        )
      }
      footer={
        <>
          <Button variant="subtle" onClick={() => onOpenChange(false)}>
            Anuluj
          </Button>
          <Button variant="primary" busy={update.isPending} onClick={save}>
            Zapisz
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {isWall ? null : (
          <Field label="Nazwa" error={errors.name}>
            {(id, d) => (
              <Input
                id={id}
                aria-describedby={d}
                aria-invalid={!!errors.name}
                maxLength={CHAT_LIMITS.channelName}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>
        )}
        <TopicField value={topic} onChange={setTopic} error={errors.topic} />
        {errors.form && !errors.name && !errors.topic ? (
          <p role="alert" className="text-sm text-red">
            {errors.form}
          </p>
        ) : null}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
      </form>
    </Modal>
  );
}
