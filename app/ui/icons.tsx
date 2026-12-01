// Small inline icon set (1.6px stroke, currentColor) so the app needs no icon library.
import type { ReactNode } from 'react';

const I = ({ children, size = 18 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export const Icon = {
  upload: (s?: number) => <I size={s}><path d="M12 16V4" /><path d="m7 9 5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></I>,
  sheet: (s?: number) => <I size={s}><rect x="4" y="3" width="16" height="18" rx="2" /><path d="M4 9h16M4 15h16M10 3v18" /></I>,
  mail: (s?: number) => <I size={s}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></I>,
  reply: (s?: number) => <I size={s}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></I>,
  sparkle: (s?: number) => <I size={s}><path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" /></I>,
  check: (s?: number) => <I size={s}><path d="m5 12 5 5 9-10" /></I>,
  x: (s?: number) => <I size={s}><path d="M6 6l12 12M18 6 6 18" /></I>,
  clock: (s?: number) => <I size={s}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></I>,
  bell: (s?: number) => <I size={s}><path d="M6 16V11a6 6 0 1 1 12 0v5l2 2H4z" /><path d="M10 20a2 2 0 0 0 4 0" /></I>,
  question: (s?: number) => <I size={s}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.5V14" /><path d="M12 17.5h.01" /></I>,
  shield: (s?: number) => <I size={s}><path d="M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z" /><path d="m9 12 2 2 4-4" /></I>,
  receipt: (s?: number) => <I size={s}><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><path d="M9 8h6M9 12h6" /></I>,
  ban: (s?: number) => <I size={s}><circle cx="12" cy="12" r="9" /><path d="m6 6 12 12" /></I>,
  star: (s?: number) => <I size={s}><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" /></I>,
  flag: (s?: number) => <I size={s}><path d="M5 21V4h11l-2 4 2 4H5" /></I>,
  eye: (s?: number) => <I size={s}><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></I>,
  download: (s?: number) => <I size={s}><path d="M12 4v12" /><path d="m7 11 5 5 5-5" /><path d="M4 20h16" /></I>,
  flask: (s?: number) => <I size={s}><path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.7 3h10.6a2 2 0 0 0 1.7-3l-5-9V3" /><path d="M7.5 15h9" /></I>,
  arrow: (s?: number) => <I size={s}><path d="M5 12h14M13 6l6 6-6 6" /></I>,
  users: (s?: number) => <I size={s}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5" /></I>,
  alert: (s?: number) => <I size={s}><path d="M12 3 2 20h20z" /><path d="M12 10v4M12 17h.01" /></I>,
};
