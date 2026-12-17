import type { ChatReaction } from '@ap/shared';
import type { ReactNode } from 'react';

/* Ikony czatu w stylu components/icons.tsx: 16×16, obrys 1.5, kolor z currentColor. */

const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const;
const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden className="shrink-0">
    {children}
  </svg>
);

export const ChatIcons = {
  plus: (
    <Svg>
      <path d="M8 3v10M3 8h10" {...s} />
    </Svg>
  ),
  hash: (
    <Svg>
      <path d="M6 2.5 5 13.5M11 2.5l-1 11M2.5 6h11M2 10h11" {...s} />
    </Svg>
  ),
  wall: (
    <Svg>
      <rect x="2" y="2" width="12" height="12" rx="1.5" {...s} />
      <path d="M2 6.5h12M6.5 6.5V14" {...s} />
    </Svg>
  ),
  reply: (
    <Svg>
      <path d="M2.5 3.5a1 1 0 011-1h9a1 1 0 011 1V9a1 1 0 01-1 1H7l-3 2.5V10h-.5a1 1 0 01-1-1z" {...s} />
    </Svg>
  ),
  smile: (
    <Svg>
      <circle cx="8" cy="8" r="6" {...s} />
      <path d="M5.5 9.5c.6.9 1.5 1.4 2.5 1.4s1.9-.5 2.5-1.4" {...s} />
      <circle cx="6" cy="6.5" r=".8" fill="currentColor" />
      <circle cx="10" cy="6.5" r=".8" fill="currentColor" />
    </Svg>
  ),
  link: (
    <Svg>
      <path
        d="M7 9a2.5 2.5 0 003.5 0l2.3-2.3a2.5 2.5 0 00-3.5-3.5L8.5 4M9 7a2.5 2.5 0 00-3.5 0L3.2 9.3a2.5 2.5 0 003.5 3.5l.8-.8"
        {...s}
      />
    </Svg>
  ),
  edit: (
    <Svg>
      <path d="M10.5 2.5 13.5 5.5 6 13H3v-3z" {...s} />
    </Svg>
  ),
  trash: (
    <Svg>
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4" {...s} />
    </Svg>
  ),
  pin: (
    <Svg>
      <path d="M6 2h4l-.5 4 2.5 2.5H4L6.5 6zM8 8.5V14" {...s} />
    </Svg>
  ),
  thread: (
    <Svg>
      <rect x="1.5" y="2" width="13" height="12" rx="1.5" {...s} />
      <path d="M10 2v12" {...s} />
    </Svg>
  ),
  back: (
    <Svg>
      <path d="m10 3-5 5 5 5" {...s} />
    </Svg>
  ),
  settings: (
    <Svg>
      <circle cx="8" cy="8" r="2" {...s} />
      <path
        d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"
        {...s}
      />
    </Svg>
  ),
  arrowDown: (
    <Svg>
      <path d="M8 3v10M4 9l4 4 4-4" {...s} />
    </Svg>
  ),
  send: (
    <Svg>
      <path d="M2 8 14 2.5 11 14 7.5 9.5zM7.5 9.5 14 2.5" {...s} />
    </Svg>
  ),
  code: (
    <Svg>
      <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" {...s} />
    </Svg>
  ),
};

/** Reakcje jako ikony (bez emoji): ten sam wygląd w każdym systemie i w aplikacji mobilnej. */
export const REACTION_ICONS: Record<ChatReaction, ReactNode> = {
  like: (
    <Svg size={14}>
      <path d="M5 7v7H2.5V7zM5 7l2.5-5c1.2 0 2 .8 2 2V6h3.3a1 1 0 011 1.2l-1.1 5.5a1 1 0 01-1 .8H5" {...s} />
    </Svg>
  ),
  done: (
    <Svg size={14}>
      <circle cx="8" cy="8" r="6" {...s} />
      <path d="m5.3 8.2 1.9 1.9 3.6-3.8" {...s} />
    </Svg>
  ),
  eyes: (
    <Svg size={14}>
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" {...s} />
      <circle cx="8" cy="8" r="2" {...s} />
    </Svg>
  ),
  question: (
    <Svg size={14}>
      <circle cx="8" cy="8" r="6" {...s} />
      <path d="M6.3 6.3a1.8 1.8 0 113 1.4c-.7.5-1.3.9-1.3 1.8" {...s} />
      <circle cx="8" cy="11.5" r=".8" fill="currentColor" />
    </Svg>
  ),
  celebrate: (
    <Svg size={14}>
      <path d="m8 2 1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2l-3.6 1.9.7-4-2.9-2.8 4-.6z" {...s} />
    </Svg>
  ),
  blocked: (
    <Svg size={14}>
      <circle cx="8" cy="8" r="6" {...s} />
      <path d="m3.8 12.2 8.4-8.4" {...s} />
    </Svg>
  ),
};
