const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const;
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0">
    {children}
  </svg>
);
export const Icons = {
  home: (
    <Svg>
      <path d="M2 7.5 8 2.5l6 5V14H10v-4H6v4H2z" {...s} />
    </Svg>
  ),
  list: (
    <Svg>
      <path d="M5 4h9M5 8h9M5 12h9" {...s} />
      <circle cx="2" cy="4" r="1" fill="currentColor" />
      <circle cx="2" cy="8" r="1" fill="currentColor" />
      <circle cx="2" cy="12" r="1" fill="currentColor" />
    </Svg>
  ),
  note: (
    <Svg>
      <path d="M3 1.5h7l3 3v10H3z" {...s} />
      <path d="M5.5 8h5M5.5 11h5" {...s} />
    </Svg>
  ),
  diagram: (
    <Svg>
      <rect x="1.5" y="2" width="5" height="4" rx="1" {...s} />
      <rect x="9.5" y="10" width="5" height="4" rx="1" {...s} />
      <path d="M4 6v3.5a1 1 0 001 1h4.5" {...s} />
      <circle cx="12" cy="4" r="2" {...s} />
    </Svg>
  ),
  artifact: (
    <Svg>
      <rect x="1.5" y="2" width="13" height="12" rx="1.5" {...s} />
      <path d="M1.5 5h13" {...s} />
      <path d="M6 8 4.5 9.5 6 11M10 8l1.5 1.5L10 11" {...s} />
    </Svg>
  ),
  download: (
    <Svg>
      <path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M2.5 13.5h11" {...s} />
    </Svg>
  ),
  external: (
    <Svg>
      <path d="M9 2.5h4.5V7M13.5 2.5 7.5 8.5M11.5 9.5v4h-9v-9h4" {...s} />
    </Svg>
  ),
  package: (
    <Svg>
      <path d="M8 1.5 14 4.5v7L8 14.5 2 11.5v-7z" {...s} />
      <path d="M2 4.5 8 7.5l6-3M8 7.5v7M5 3l6 3" {...s} />
    </Svg>
  ),
  terminal: (
    <Svg>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" {...s} />
      <path d="m4.5 6 2 2-2 2M8.5 10.5h3" {...s} />
    </Svg>
  ),
  folder: (
    <Svg>
      <path d="M1.5 3.5h5l1.5 2h6.5v8h-13z" {...s} />
    </Svg>
  ),
  pulse: (
    <Svg>
      <path d="M1 8h3l2-5 4 10 2-5h3" {...s} />
    </Svg>
  ),
  chat: (
    <Svg>
      <path d="M2.5 3.5a1 1 0 011-1h9a1 1 0 011 1v6.5a1 1 0 01-1 1H7l-3 2.5v-2.5h-.5a1 1 0 01-1-1z" {...s} />
      <path d="M5.5 6h5M5.5 8.25h3" {...s} />
    </Svg>
  ),
  users: (
    <Svg>
      <circle cx="6" cy="5" r="2.5" {...s} />
      <path
        d="M1.5 14c0-3 2-4.5 4.5-4.5s4.5 1.5 4.5 4.5M11 3a2.5 2.5 0 010 5M12 9.5c1.7.4 2.5 2 2.5 4.5"
        {...s}
      />
    </Svg>
  ),
  agent: (
    <Svg>
      <path
        d="M8 1.75 9.4 5.6 13.25 7 9.4 8.4 8 12.25 6.6 8.4 2.75 7 6.6 5.6z"
        {...s}
        strokeLinejoin="round"
      />
      <path d="M12.5 11.25v3M11 12.75h3" {...s} strokeLinecap="round" />
    </Svg>
  ),
  bot: (
    <Svg>
      <rect x="2" y="5" width="12" height="9" rx="2" {...s} />
      <path d="M8 2v3" {...s} />
      <circle cx="6" cy="9.5" r="1" fill="currentColor" />
      <circle cx="10" cy="9.5" r="1" fill="currentColor" />
    </Svg>
  ),
  trash: (
    <Svg>
      <path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4" {...s} />
    </Svg>
  ),
  menu: (
    <Svg>
      <path d="M2 4h12M2 8h12M2 12h12" {...s} strokeWidth={2} />
    </Svg>
  ),
  bell: (
    <Svg>
      <path d="M4 11V7a4 4 0 018 0v4l1.5 1.5h-11zM6.5 14h3" {...s} />
    </Svg>
  ),
  search: (
    <Svg>
      <circle cx="7" cy="7" r="4.5" {...s} />
      <path d="M10.5 10.5L14 14" {...s} />
    </Svg>
  ),
  inbox: (
    <Svg>
      <path d="M1.5 9l2-6.5h9l2 6.5v4.5h-13zM1.5 9h4l1 2h3l1-2h4" {...s} />
    </Svg>
  ),
  close: (
    <Svg>
      <path d="M4 4l8 8M12 4l-8 8" {...s} />
    </Svg>
  ),
  phone: (
    <Svg>
      <rect x="4.5" y="1.5" width="7" height="13" rx="1.5" {...s} />
      <path d="M7 12.5h2" {...s} />
    </Svg>
  ),
  key: (
    <Svg>
      <circle cx="5" cy="10.5" r="3" {...s} />
      <path d="M7.2 8.3L13.5 2M11 4.5l1.8 1.8M9.5 6l1.3 1.3" {...s} />
    </Svg>
  ),
  lock: (
    <Svg>
      <rect x="3" y="7" width="10" height="7.5" rx="1.5" {...s} />
      <path d="M5.5 7V5a2.5 2.5 0 015 0v2M8 10v1.5" {...s} />
    </Svg>
  ),
  mail: (
    <Svg>
      <rect x="1.5" y="3.5" width="13" height="9" rx="1.5" {...s} />
      <path d="M2 4.5l6 4.5 6-4.5" {...s} />
    </Svg>
  ),
  check: (
    <Svg>
      <path d="M3 8.5l3 3 7-7" {...s} strokeWidth={2} />
    </Svg>
  ),
  checkCircle: (
    <Svg>
      <circle cx="8" cy="8" r="6.5" {...s} />
      <path d="M5 8.2l2 2 4-4.2" {...s} />
    </Svg>
  ),
  warn: (
    <Svg>
      <path d="M8 1.8l6.5 11.7h-13z" {...s} />
      <path d="M8 6.2v3.3" {...s} />
      <circle cx="8" cy="11.6" r=".8" fill="currentColor" />
    </Svg>
  ),
  info: (
    <Svg>
      <circle cx="8" cy="8" r="6.5" {...s} />
      <path d="M8 7.2v4" {...s} />
      <circle cx="8" cy="4.9" r=".8" fill="currentColor" />
    </Svg>
  ),
  refresh: (
    <Svg>
      <path d="M13.5 6.5A5.5 5.5 0 003.3 4.6M2.5 9.5a5.5 5.5 0 0010.2 1.9" {...s} />
      <path d="M3 1.8v3h3M13 14.2v-3h-3" {...s} />
    </Svg>
  ),
  globe: (
    <Svg>
      <circle cx="8" cy="8" r="6.5" {...s} />
      <path
        d="M1.5 8h13M8 1.5c2 2 2.8 4 2.8 6.5S10 12.5 8 14.5M8 1.5C6 3.5 5.2 5.5 5.2 8s.8 4.5 2.8 6.5"
        {...s}
      />
    </Svg>
  ),
  webhook: (
    <Svg>
      <circle cx="4" cy="11.5" r="2" {...s} />
      <circle cx="12" cy="11.5" r="2" {...s} />
      <circle cx="8" cy="4" r="2" {...s} />
      <path d="M7 5.8L4.8 9.7M9 5.8l2.2 3.9M6 11.5h4" {...s} />
    </Svg>
  ),
  clock: (
    <Svg>
      <circle cx="8" cy="8" r="6.5" {...s} />
      <path d="M8 4.5V8l2.5 1.5" {...s} />
    </Svg>
  ),
  keyboard: (
    <Svg>
      <rect x="1" y="4" width="14" height="8.5" rx="1.5" {...s} />
      <path d="M3.5 6.5h1M6 6.5h1M8.5 6.5h1M11 6.5h1.5M3.5 8.5h1M11.5 8.5h1M5 10.5h6" {...s} />
    </Svg>
  ),
  copy: (
    <Svg>
      <rect x="5" y="5" width="9" height="9" rx="1.5" {...s} />
      <path d="M11 5V3.5A1.5 1.5 0 009.5 2h-6A1.5 1.5 0 002 3.5v6A1.5 1.5 0 003.5 11H5" {...s} />
    </Svg>
  ),
  eye: (
    <Svg>
      <path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" {...s} />
      <circle cx="8" cy="8" r="2" {...s} />
    </Svg>
  ),
  eyeOff: (
    <Svg>
      <path
        d="M6.6 3.2A7 7 0 018 3c4.5 0 7 5 7 5a12 12 0 01-1.9 2.5M4.3 4.4C2.2 5.7 1 8 1 8s2.5 5 7 5c1.3 0 2.5-.4 3.5-1M2 2l12 12"
        {...s}
      />
      <path d="M6.6 6.6a2 2 0 002.8 2.8" {...s} />
    </Svg>
  ),
  plusCircle: (
    <Svg>
      <circle cx="8" cy="8" r="6.5" {...s} />
      <path d="M8 5v6M5 8h6" {...s} />
    </Svg>
  ),
  logout: (
    <Svg>
      <path d="M6 2.5H3.5a1 1 0 00-1 1v9a1 1 0 001 1H6M10.5 11L13.5 8l-3-3M13.5 8H6" {...s} />
    </Svg>
  ),
};
