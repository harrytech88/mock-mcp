import type { CSSProperties } from 'react';

const P: Record<string, string> = {
  mail: 'M4 5h16v14H4z M4 7l8 6 8-6',
  inbox: 'M3 13l3-8h12l3 8v6H3z M3 13h5l2 3h4l2-3h5',
  send: 'M22 2L11 13 M22 2l-7 20-4-9-9-4z',
  draft: 'M4 4h16v16H4z M8 9h8 M8 13h8 M8 17h5',
  archive: 'M3 4h18v4H3z M5 8v12h14V8 M10 12h4',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v6 M14 11v6',
  star: 'M12 3l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.8 6.2 20.9l1.1-6.5L2.6 9.8l6.5-.9z',
  reply: 'M9 17l-5-5 5-5 M4 12h11a5 5 0 015 5v2',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16z M21 21l-4.3-4.3',
  plus: 'M12 5v14 M5 12h14',
  close: 'M6 6l12 12 M18 6L6 18',
  check: 'M5 12l5 5 9-10',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  chevronDown: 'M6 9l6 6 6-6',
  refresh: 'M21 12a9 9 0 11-3-6.7 M21 3v6h-6',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  ticket: 'M4 7h16v3a2 2 0 000 4v3H4v-3a2 2 0 000-4z M14 7v10',
  folder: 'M3 6h6l2 2h10v11H3z',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  video: 'M3 6h12v12H3z M15 10l6-3v10l-6-3',
  chat: 'M4 5h16v11H9l-5 4z',
  doc: 'M6 3h12v18H6z M9 8h6 M9 12h6 M9 16h4',
  headset: 'M4 14v-2a8 8 0 0116 0v2 M4 14h3v6H5a1 1 0 01-1-1z M20 14h-3v6h2a1 1 0 001-1z M17 20a4 4 0 01-4 2h-1',
  users: 'M8 11a4 4 0 100-8 4 4 0 000 8z M2 21v-2a5 5 0 015-5h2a5 5 0 015 5v2 M16 3.5a4 4 0 010 7.5 M22 21v-2a5 5 0 00-3-4.6',
  user: 'M12 12a4 4 0 100-8 4 4 0 000 8z M4 21v-1a6 6 0 016-6h4a6 6 0 016 6v1',
  briefcase: 'M3 8h18v12H3z M9 8V5h6v3 M3 13h18',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  plug: 'M9 2v6 M15 2v6 M6 8h12v4a6 6 0 01-12 0z M12 18v4',
  clock: 'M12 21a9 9 0 100-18 9 9 0 000 18z M12 7v5l3 2',
  download: 'M12 3v12 M7 11l5 5 5-5 M4 21h16',
  upload: 'M12 16V4 M7 8l5-5 5 5 M4 21h16',
  share: 'M18 8a3 3 0 100-6 3 3 0 000 6z M6 15a3 3 0 100-6 3 3 0 000 6z M18 22a3 3 0 100-6 3 3 0 000 6z M8.6 13.5l6.8 4 M15.4 6.5l-6.8 4',
  external: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6',
  edit: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  alert: 'M12 3l10 18H2z M12 10v5 M12 18v.5',
  ban: 'M12 21a9 9 0 100-18 9 9 0 000 18z M5.6 5.6l12.8 12.8',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 15a3 3 0 100-6 3 3 0 000 6z',
  history: 'M3 12a9 9 0 109-9 9 9 0 00-7.5 4 M3 3v4h4 M12 7v5l3 2',
  list: 'M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01',
  columns: 'M4 4h4v16H4z M10 4h4v16h-4z M16 4h4v16h-4z',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 018 0v4',
  globe: 'M12 21a9 9 0 100-18 9 9 0 000 18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18',
  activity: 'M2 12h4l3-8 6 16 3-8h4',
  phone: 'M5 3h4l2 5-3 2a12 12 0 005 5l2-3 5 2v4a2 2 0 01-2 2A17 17 0 013 5a2 2 0 012-2z',
  mapPin: 'M12 21s7-6 7-12a7 7 0 10-14 0c0 6 7 12 7 12z M12 12a3 3 0 100-6 3 3 0 000 6z',
  dollar: 'M12 2v20 M17 6a5 5 0 00-5-2c-3 0-5 1.6-5 4s2 3.2 5 4 5 1.5 5 4-2 4-5 4a5 5 0 01-5-2',
  key: 'M15 7a4 4 0 11-3.4 6.1L4 21H2v-3l7.9-7.9A4 4 0 0115 7z M16.5 8.5h.01',
  arrowRight: 'M5 12h14 M13 6l6 6-6 6',
  arrowUpRight: 'M7 17L17 7 M8 7h9v9',
  info: 'M12 21a9 9 0 100-18 9 9 0 000 18z M12 11v5 M12 8v.5',
  award: 'M12 15a6 6 0 100-12 6 6 0 000 12z M8.5 14L7 22l5-3 5 3-1.5-8',
  door: 'M4 21h16 M6 21V4h12v17 M14 12h.01',
  target: 'M12 21a9 9 0 100-18 9 9 0 000 18z M12 17a5 5 0 100-10 5 5 0 000 10z M12 13a1 1 0 100-2 1 1 0 000 2z',
  monitor: 'M3 4h18v11H3z M8 20h8 M12 15v5',
  box: 'M21 8l-9-5-9 5 9 5 9-5z M3 8v8l9 5 9-5V8 M12 13v8',
};

export function Icon({ name, size = 16, className, style }: { name: keyof typeof P | string; size?: number; className?: string; style?: CSSProperties }) {
  const d = P[name] || P.info;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" className={className} style={style} aria-hidden="true">
      {d.split(' M').map((seg, i) => (
        <path key={i} d={i === 0 ? seg : 'M' + seg} />
      ))}
    </svg>
  );
}

export type IconName = keyof typeof P;
