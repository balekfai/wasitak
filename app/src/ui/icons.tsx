import React from 'react';

// مجموعة أيقونات موحدة (خطية، سماكة واحدة، تأخذ لون النص الحالي) — بدون أي مكتبة خارجية
const P = (d: string) => <path d={d} />;
const C = (cx: number, cy: number, r: number) => <circle cx={cx} cy={cy} r={r} />;

const ICONS: Record<string, React.ReactNode> = {
  home: P('M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'),
  grid: P('M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z'),
  cart: <>{P('M3 4h2l2.4 11.2a1 1 0 0 0 1 .8h8.8a1 1 0 0 0 1-.8L20 8H6')}{C(9, 20, 1)}{C(17, 20, 1)}</>,
  box: P('M21 8 12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8'),
  user: <>{C(12, 8, 4)}{P('M4 21a8 8 0 0 1 16 0')}</>,
  pin: <>{P('M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z')}{C(12, 9.5, 2.5)}</>,
  pill: P('M10.5 20.5a5 5 0 0 1-7-7l10-10a5 5 0 0 1 7 7zM8.5 8.5l7 7'),
  shirt: P('M8 3 3 6l2 4 3-1v12h8V9l3 1 2-4-5-3a4 4 0 0 1-8 0z'),
  dress: P('M9 3h6l-1 6 4 12H6l4-12z'),
  baby: <>{C(12, 12, 9)}{P('M8 14s1.5 2 4 2 4-2 4-2M9 9.5h.01M15 9.5h.01')}</>,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" />{P('M11 18h2')}</>,
  spray: P('M8 8h8v13H8zM10 8V5h4v3M14 4h4'),
  cooking: P('M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 21V3c-2.5 1.5-3 4-3 7s1 4 3 4'),
  bag: <>{P('M5 8h14l1 13H4z')}{P('M9 8a3 3 0 0 1 6 0')}</>,
  car: <>{P('M3 16v-4l2-5h14l2 5v4M3 16v2h3v-2M18 16v2h3v-2M3 16h18')}{C(7.5, 13, 1)}{C(16.5, 13, 1)}</>,
  store: P('M4 9l1-5h14l1 5M4 9a2.5 2.5 0 0 0 5 0 2.5 2.5 0 0 0 6 0 2.5 2.5 0 0 0 5 0M5 11v9h14v-9M10 20v-5h4v5'),
  plus: P('M12 5v14M5 12h14'),
  send: P('M22 2 11 13M22 2l-7 20-4-9-9-4z'),
  chat: P('M21 12a8 8 0 0 1-11.6 7.1L3 21l1.9-5.4A8 8 0 1 1 21 12z'),
  truck: <>{P('M2 6h11v10H2zM13 9h4l3 3v4h-7')}{C(6, 18, 2)}{C(17, 18, 2)}</>,
  check: P('M5 12.5l4.5 4.5L19 7.5'),
  'check-circle': <>{C(12, 12, 9)}{P('m8.5 12 2.5 2.5 4.5-5')}</>,
  x: P('M6 6l12 12M18 6 6 18'),
  'phone-call': P('M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z'),
  alert: P('M12 3 2 20h20zM12 10v4M12 17h.01'),
  chart: P('M4 20V4M4 20h16M8 16v-5M12 16V7M16 16v-8'),
  megaphone: P('M3 11v2a1 1 0 0 0 1 1h3l8 4V6L7 10H4a1 1 0 0 0-1 1zM18 9a4 4 0 0 1 0 6'),
  tag: <>{P('M3 12V4h8l10 10-8 8z')}{C(7.5, 8.5, 1)}</>,
  wallet: P('M4 7h15a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12M16 14h.01'),
  users: <>{C(9, 8, 3.5)}{P('M2.5 20a6.5 6.5 0 0 1 13 0M16 4.8a3.5 3.5 0 0 1 0 6.4M18 14a6.5 6.5 0 0 1 3.5 6')}</>,
  puzzle: P('M10 4a2 2 0 1 1 4 0v2h4v4h-2a2 2 0 1 0 0 4h2v6h-6v-2a2 2 0 1 0-4 0v2H4v-6h2a2 2 0 1 0 0-4H4V6h6z'),
  receipt: P('M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6'),
  logout: P('M9 4H5v16h4M16 8l4 4-4 4M20 12H9'),
  menu: P('M4 6h16M4 12h16M4 18h16'),
  sparkles: P('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z'),
  star: P('M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z'),
  play: P('M7 4l13 8-13 8z'),
  'arrow-left': P('M19 12H5M11 6l-6 6 6 6'),
  corner: P('M5 4v8a2 2 0 0 0 2 2h12M15 10l4 4-4 4'),
  search: <>{C(11, 11, 7)}{P('M20 20l-3.5-3.5')}</>,
  bell: P('M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0'),
  clock: <>{C(12, 12, 9)}{P('M12 7v5l3 2')}</>,
};

export function Icon({ name, size, fill, className, style }: { name: string; size?: number; fill?: boolean; className?: string; style?: React.CSSProperties }) {
  return <svg className={'ic' + (className ? ' ' + className : '')} viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false"
    fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={style}>{ICONS[name] || ICONS.bag}</svg>;
}
