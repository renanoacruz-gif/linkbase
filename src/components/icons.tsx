// Ícones em linha única (traço 1.7), inspirados na linguagem dos SF Symbols.
const P: Record<string, string> = {
  home: "M3.5 10.5 12 4l8.5 6.5V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z",
  library: "M5 4h3v16H5zM10 4h3v16h-3zM15.2 5.2l2.9-.8 3.9 15.1-2.9.8z",
  inbox: "M3 13.5 5.5 5h13l2.5 8.5V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 13.5h5l1.5 2.5h5l1.5-2.5h5",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.3 15.3 20 20",
  collection: "M4 7h16v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zM6 4h12M8 4V3M16 4V3",
  project: "M12 3 20 7.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5",
  prompt: "M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-7l-4 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 9.5h8M8 12.5h5",
  assistant: "M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9zM18.5 15l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9z",
  map: "M6 6.5a2 2 0 1 0 0-.01M18 5a2 2 0 1 0 0-.01M12 18.5a2 2 0 1 0 0-.01M17.5 16a1.5 1.5 0 1 0 0-.01M7.6 7.4l3.3 9.3M8 6.3l8-1M13.6 17.4l2.6-1M18 7v7.5",
  settings: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 13.5l1.6 1.2-2 3.4-1.9-.8a7 7 0 0 1-1.7 1l-.3 2H11l-.3-2a7 7 0 0 1-1.7-1l-1.9.8-2-3.4 1.6-1.2a7 7 0 0 1 0-2L5.1 10.3l2-3.4 1.9.8a7 7 0 0 1 1.7-1l.3-2h4l.3 2a7 7 0 0 1 1.7 1l1.9-.8 2 3.4-1.6 1.2a7 7 0 0 1 0 2z",
  plus: "M12 5v14M5 12h14",
  share: "M12 3.5v11M8 7.5l4-4 4 4M6.5 11H5.5a1 1 0 0 0-1 1v7.5a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1V12a1 1 0 0 0-1-1h-1",
  x: "M6 6l12 12M18 6 6 18",
  check: "M5 12.5 9.5 17 19 7",
  star: "M12 3.8l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.7l-5.1 2.7 1-5.6-4.1-4 5.7-.8z",
  link: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1.2-1.2",
  external: "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5",
  github: "M9 19c-4 1.3-4-2-5.5-2.5M14.5 21v-3.4a3 3 0 0 0-.8-2.3c2.7-.3 5.5-1.3 5.5-6a4.7 4.7 0 0 0-1.3-3.2 4.3 4.3 0 0 0-.1-3.2s-1-.3-3.4 1.3a11.6 11.6 0 0 0-6 0C6 2.6 5 2.9 5 2.9a4.3 4.3 0 0 0-.1 3.2A4.7 4.7 0 0 0 3.6 9.3c0 4.6 2.8 5.7 5.5 6a3 3 0 0 0-.8 2.3V21",
  file: "M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7zM14 3v4h4M9 12h6M9 15.5h6",
  note: "M5 4h14v12l-4 4H5zM15 20v-4h4M8 8.5h8M8 12h5",
  trash: "M4.5 6.5h15M9.5 6.5V4.5h5v2M6.5 6.5l.9 13h9.2l.9-13M10 10v6.5M14 10v6.5",
  edit: "M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4",
  refresh: "M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4",
  filter: "M4 5h16l-6 7.5V19l-4 1.5v-8z",
  list: "M8.5 6.5h11.5M8.5 12h11.5M8.5 17.5h11.5M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  table: "M4 5h16v14H4zM4 10h16M4 14.5h16M10 10v9",
  sidebar: "M4 5h16v14H4zM9.5 5v14",
  chevronRight: "M9 5l7 7-7 7",
  chevronLeft: "M15 5l-7 7 7 7",
  chevronDown: "M5 9l7 7 7-7",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  download: "M12 4v12M7 11l5 5 5-5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  warning: "M12 4 2.5 20h19zM12 10v4.5M12 17.2v.1",
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20a7.5 7.5 0 0 1 15 0",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.8v.1",
  help: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.6 9.7a2.5 2.5 0 1 1 3.5 2.3c-.7.4-1.1.9-1.1 1.7M12 16.8v.1",
  menu: "M4 7h16M4 12h16M4 17h16",
  wifiOff: "M3 3l18 18M8.5 16.5a5 5 0 0 1 7 0M5 13a10 10 0 0 1 4-2.3M19 13a10 10 0 0 0-2.4-1.7M2 9.5a15 15 0 0 1 4.5-2.8M22 9.5A15 15 0 0 0 11 5.2M12 20h.01",
  video: "M4 6h12v12H4zM16 10l5-3v10l-5-3",
  book: "M4 5.5C6.5 4 9.5 4 12 5.5v14c-2.5-1.5-5.5-1.5-8 0zM20 5.5C17.5 4 14.5 4 12 5.5v14c2.5-1.5 5.5-1.5 8 0z",
  bolt: "M13 3 5 13.5h6l-1 7.5 8-10.5h-6z",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z",
  app: "M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM10.5 18h3",
  package: "M12 3l8 4.5v9L12 21l-8-4.5v-9zM8 5.3l8 4.4M12 12v9",
  puzzle: "M9 4h3.5a2 2 0 1 1 4 0H20v4a2 2 0 1 1 0 4v4h-3.5a2 2 0 1 0-4 0H9v-3.5a2 2 0 1 1 0-4z",
  braces: "M8 4c-2 0-2.5 1-2.5 3v2.5c0 1.2-.7 2-2 2.5 1.3.5 2 1.3 2 2.5V17c0 2 .5 3 2.5 3M16 4c2 0 2.5 1 2.5 3v2.5c0 1.2.7 2 2 2.5-1.3.5-2 1.3-2 2.5V17c0 2-.5 3-2.5 3",
  cap: "M2.5 9.5 12 5l9.5 4.5L12 14zM6 11.5v4.5c3.5 2.5 8.5 2.5 12 0v-4.5M21.5 9.5v5",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  send: "M12 19V5M6 11l6-6 6 6",
  merge: "M7 4v6a4 4 0 0 0 4 4h6M14 11l3 3-3 3M7 20v-6",
  eye: "M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20.5a2 2 0 0 0 4 0",
  logout: "M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10",
  sparkles: "M12 3.5l1.9 4.6 4.6 1.9-4.6 1.9L12 16.5l-1.9-4.6L5.5 10l4.6-1.9z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  folder: "M3.5 6.5h6l2 2h9v10.5h-17z",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  history: "M4 12a8 8 0 1 0 2.3-5.7L4 8.5M4 4v4.5h4.5M12 8v4.5l3 2",
  install: "M12 3v11M8 10l4 4 4-4M5 17h14v3H5z",
  device: "M7 3h10v18H7zM11 18h2",
  at: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM16 8v5.2a2.3 2.3 0 0 0 4.6 0V12a8.6 8.6 0 1 0-3.4 6.9",
  carousel: "M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 8v8M21 8v8",
};

export function Icon({ name, size, label, className }: { name: keyof typeof P | string; size?: number; label?: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label} className={className}>
      <path d={P[name] || P.info} />
    </svg>
  );
}

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className="mark" aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#141617" stroke="#2B302D" />
      <rect x="8" y="9" width="16" height="3" rx="1.5" fill="#3A403D" />
      <rect x="8" y="14.5" width="16" height="3" rx="1.5" fill="#5E6663" />
      <rect x="8" y="20" width="10" height="3" rx="1.5" fill="#C6FF00" />
    </svg>
  );
}

export const TYPE_ICON: Record<string, string> = {
  github: "github", skill: "bolt", guia: "book", documentacao: "book", artigo: "file", video: "video", curso: "cap", pacote: "package",
  extensao: "puzzle", api: "braces", prompt: "prompt", pdf: "file", nota: "note", aplicativo: "app", ferramenta: "globe", site: "globe",
};
