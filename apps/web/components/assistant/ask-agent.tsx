'use client';

import type { AssistantContextType } from '@ap/shared';
import Link from 'next/link';
import { useAssistantStatus } from '@/lib/assistant';
import { Icons } from '../icons';
import { cx } from '../ui';

/** „Zapytaj agenta” w nagłówku obiektu: nowa rozmowa z kontekstem tego obiektu (ADR-029). */
export function AskAgentButton({
  type,
  objectKey,
  className,
}: {
  type: AssistantContextType;
  objectKey: string;
  className?: string;
}) {
  const status = useAssistantStatus();
  if (!status.data?.available) return null;
  return (
    <Link
      href={`/agent/new?type=${type}&key=${encodeURIComponent(objectKey)}`}
      title={`Zapytaj ${status.data.name} o ${objectKey}`}
      aria-label="Zapytaj agenta"
      className={cx(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[3px] px-2 font-medium text-agent hover:bg-agentbg max-md:min-h-10 max-md:min-w-10 max-md:justify-center',
        className,
      )}
    >
      {Icons.agent}
      <span className="max-md:sr-only">Zapytaj agenta</span>
    </Link>
  );
}
