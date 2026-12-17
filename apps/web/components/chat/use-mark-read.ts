'use client';

import { useEffect, useRef } from 'react';
import { useMarkRead } from '@/lib/chat';

/**
 * Oznacza kanał jako przeczytany do najnowszej wiadomości, gdy kanał jest otwarty, a okno ma fokus
 * (z opóźnieniem, żeby seria wiadomości dała jedno zapytanie). Po powrocie do okna sprawdza ponownie.
 */
export function useMarkChannelRead(slug: string, newestId: string | undefined, unread: number) {
  const { mutate } = useMarkRead();
  const marked = useRef<string | null>(null);
  useEffect(() => {
    if (!newestId) return;
    const tryMark = () => {
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return;
      if (marked.current === newestId && !unread) return;
      marked.current = newestId;
      mutate({ slug, messageId: newestId });
    };
    const t = window.setTimeout(tryMark, 800);
    window.addEventListener('focus', tryMark);
    document.addEventListener('visibilitychange', tryMark);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('focus', tryMark);
      document.removeEventListener('visibilitychange', tryMark);
    };
  }, [slug, newestId, unread, mutate]);
}
