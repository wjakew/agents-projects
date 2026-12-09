const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5 } as const;
const Svg = ({ children }: { children: React.ReactNode }) => (
  <svg viewBox="0 0 16 16" width={16} height={16} aria-hidden className="shrink-0">
    {children}
  </svg>
);
export const Icons = {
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
  users: (
    <Svg>
      <circle cx="6" cy="5" r="2.5" {...s} />
      <path
        d="M1.5 14c0-3 2-4.5 4.5-4.5s4.5 1.5 4.5 4.5M11 3a2.5 2.5 0 010 5M12 9.5c1.7.4 2.5 2 2.5 4.5"
        {...s}
      />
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
};
