/** Ikony paska narzędzi edytora (16 px, obrys w kolorze tekstu). */
const s = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0">
    {children}
  </svg>
);

export const EIcons = {
  bold: (
    <Svg>
      <path d="M4.5 3h4.25a2.5 2.5 0 0 1 0 5H4.5zM4.5 8h5a2.5 2.5 0 0 1 0 5h-5z" {...s} strokeWidth={1.8} />
    </Svg>
  ),
  italic: (
    <Svg>
      <path d="M10 3H6.5M9.5 13H6M9 3 7 13" {...s} />
    </Svg>
  ),
  strike: (
    <Svg>
      <path
        d="M2.5 8h11M10.8 4.6C10.4 3.6 9.3 3 8 3 6.3 3 5 4 5 5.3c0 .9.5 1.5 1.3 1.9M5.2 11.2C5.6 12.3 6.7 13 8.1 13 9.9 13 11 12 11 10.6"
        {...s}
      />
    </Svg>
  ),
  code: (
    <Svg>
      <path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" {...s} />
    </Svg>
  ),
  link: (
    <Svg>
      <path
        d="M6.8 9.2a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.6.6M9.2 6.8a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.6-.6"
        {...s}
      />
    </Svg>
  ),
  unlink: (
    <Svg>
      <path
        d="M9.5 3.5l.3-.3a2.8 2.8 0 0 1 4 4l-1 1M6.5 12.5l-.3.3a2.8 2.8 0 0 1-4-4l1-1M2.5 2.5l11 11"
        {...s}
      />
    </Svg>
  ),
  bullet: (
    <Svg>
      <path d="M6 4h8M6 8h8M6 12h8" {...s} />
      <circle cx="2.75" cy="4" r="1" fill="currentColor" />
      <circle cx="2.75" cy="8" r="1" fill="currentColor" />
      <circle cx="2.75" cy="12" r="1" fill="currentColor" />
    </Svg>
  ),
  ordered: (
    <Svg>
      <path
        d="M6.5 4H14M6.5 8H14M6.5 12H14M2 3l1-.5V6M2 9.2c.2-.5.6-.7 1-.7.6 0 1 .4 1 .9 0 .8-2 1.6-2 2.6h2"
        {...s}
        strokeWidth={1.2}
      />
    </Svg>
  ),
  task: (
    <Svg>
      <rect x="2" y="2.5" width="5" height="5" rx="1.2" {...s} />
      <path d="m3.3 5 1 1 1.6-1.8M9.5 5H14M9.5 11H14" {...s} />
      <rect x="2" y="8.5" width="5" height="5" rx="1.2" {...s} />
    </Svg>
  ),
  quote: (
    <Svg>
      <path d="M3 3v10M6.5 5H13M6.5 8H13M6.5 11h4" {...s} />
    </Svg>
  ),
  codeBlock: (
    <Svg>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.75" {...s} />
      <path d="m5.5 6.5-1.5 1.5 1.5 1.5M8 10.5h3" {...s} />
    </Svg>
  ),
  table: (
    <Svg>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...s} />
      <path d="M1.75 6.5h12.5M1.75 10h12.5M6 6.5v6.75M10 6.5v6.75" {...s} />
    </Svg>
  ),
  image: (
    <Svg>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...s} />
      <circle cx="5.5" cy="6.25" r="1.25" {...s} />
      <path d="m2 12 3.8-3.6 2.7 2.4 2-1.8L14 12" {...s} />
    </Svg>
  ),
  divider: (
    <Svg>
      <path d="M2 8h12M4 4.5h8M4 11.5h8" {...s} strokeOpacity={0.5} />
      <path d="M2 8h12" {...s} />
    </Svg>
  ),
  undo: (
    <Svg>
      <path d="M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H7" {...s} />
    </Svg>
  ),
  redo: (
    <Svg>
      <path d="m10.5 3 3 3-3 3M13.5 6h-7a4 4 0 0 0 0 8H9" {...s} />
    </Svg>
  ),
  text: (
    <Svg>
      <path d="M3 4V3h10v1M8 3v10M6 13h4" {...s} />
    </Svg>
  ),
  h1: (
    <Svg>
      <path d="M2 3.5v9M7.5 3.5v9M2 8h5.5M11 6.5l2-1.5v7.5" {...s} />
    </Svg>
  ),
  h2: (
    <Svg>
      <path
        d="M2 3.5v9M7 3.5v9M2 8h5M10 7c.2-.9.9-1.5 1.8-1.5 1 0 1.7.7 1.7 1.6 0 1.6-3.5 2.6-3.5 5.4h3.6"
        {...s}
      />
    </Svg>
  ),
  h3: (
    <Svg>
      <path
        d="M2 3.5v9M7 3.5v9M2 8h5M10 5.5h3.3l-1.9 2.4c1.2 0 2.1.7 2.1 1.9 0 1.1-.9 1.9-2 1.9-.8 0-1.4-.4-1.7-1"
        {...s}
      />
    </Svg>
  ),
  plus: (
    <Svg>
      <path d="M8 3v10M3 8h10" {...s} />
    </Svg>
  ),
  trash: (
    <Svg>
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4" {...s} />
    </Svg>
  ),
  rowAbove: (
    <Svg>
      <rect x="2" y="7.5" width="12" height="6" rx="1" {...s} />
      <path d="M8 1.5v4M6 3.5h4" {...s} />
    </Svg>
  ),
  rowBelow: (
    <Svg>
      <rect x="2" y="2.5" width="12" height="6" rx="1" {...s} />
      <path d="M8 10.5v4M6 12.5h4" {...s} />
    </Svg>
  ),
  colLeft: (
    <Svg>
      <rect x="7.5" y="2" width="6" height="12" rx="1" {...s} />
      <path d="M1.5 8h4M3.5 6v4" {...s} />
    </Svg>
  ),
  colRight: (
    <Svg>
      <rect x="2.5" y="2" width="6" height="12" rx="1" {...s} />
      <path d="M10.5 8h4M12.5 6v4" {...s} />
    </Svg>
  ),
  rowDelete: (
    <Svg>
      <rect x="2" y="5" width="12" height="6" rx="1" {...s} />
      <path d="m6.5 6.5 3 3M9.5 6.5l-3 3" {...s} />
    </Svg>
  ),
  colDelete: (
    <Svg>
      <rect x="5" y="2" width="6" height="12" rx="1" {...s} />
      <path d="m6.5 6.5 3 3M9.5 6.5l-3 3" {...s} />
    </Svg>
  ),
  header: (
    <Svg>
      <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" {...s} />
      <path d="M1.75 6.5h12.5" {...s} />
      <path d="M2.5 3.5h11v2.5h-11z" fill="currentColor" fillOpacity={0.35} />
    </Svg>
  ),
  source: (
    <Svg>
      <path d="M2 12V4l3 3.5L8 4v8M11.5 4v7.5M9.5 9.5l2 2.5 2-2.5" {...s} />
    </Svg>
  ),
};
