'use client';

import { CHAT_LIMITS } from '@ap/shared';
import { type Ref, useEffect, useState } from 'react';
import { cx } from '../ui';
import { useCanWrite } from '../work';
import { ChatIcons } from './chat-icons';
import { ChatInput } from './chat-input';

const draftKey = (slug: string, parentId: string | null) => `ap:chat-draft:${slug}:${parentId ?? ''}`;

/** Szkic wiadomości w sessionStorage: przetrwa przejście do innego kanału i odświeżenie karty. */
export function useDraft(slug: string, parentId: string | null) {
  const key = draftKey(slug, parentId);
  const [value, setValue] = useState('');
  useEffect(() => setValue(sessionStorage.getItem(key) ?? ''), [key]);
  const set = (v: string) => {
    setValue(v);
    if (v) sessionStorage.setItem(key, v);
    else sessionStorage.removeItem(key);
  };
  return [value, set] as const;
}

export const COMPOSER_HINT = 'Enter wysyła · Shift+Enter nowa linia · Markdown';

/** Pole nowej wiadomości w kanale albo w wątku. */
export function Composer({
  slug,
  parentId = null,
  onSend,
  label,
  placeholder,
  autoFocus,
  inputRef,
  hint = true,
  className,
}: {
  slug: string;
  parentId?: string | null;
  onSend: (body: string) => void;
  label: string;
  placeholder: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLTextAreaElement>;
  hint?: boolean;
  className?: string;
}) {
  const canWrite = useCanWrite();
  const [body, setBody] = useDraft(slug, parentId);
  if (!canWrite)
    return (
      <p className={cx('rounded-md bg-soft px-3 py-2 text-[13px] text-sub', className)}>
        Masz dostęp tylko do odczytu, więc nie możesz pisać w czacie.
      </p>
    );
  const ok = body.trim().length > 0 && body.length <= CHAT_LIMITS.body;
  const submit = () => {
    if (!ok) return;
    onSend(body.trim());
    setBody('');
  };
  return (
    <div className={className}>
      <ChatInput
        label={label}
        placeholder={placeholder}
        value={body}
        onChange={setBody}
        onSubmit={submit}
        autoFocus={autoFocus}
        inputRef={inputRef}
        maxLength={CHAT_LIMITS.body}
        footer={
          <button
            type="button"
            aria-label="Wyślij"
            title="Wyślij (Enter)"
            disabled={!ok}
            onClick={submit}
            className="grid size-7 cursor-pointer place-items-center rounded-[3px] text-blue hover:bg-bluebg disabled:cursor-not-allowed disabled:text-sub disabled:opacity-60 disabled:hover:bg-transparent max-md:size-9"
          >
            {ChatIcons.send}
          </button>
        }
      />
      {hint ? <p className="mt-1 px-1 text-[11px] text-sub max-md:hidden">{COMPOSER_HINT}</p> : null}
    </div>
  );
}
