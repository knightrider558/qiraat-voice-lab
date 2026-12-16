import React from 'react';

// Small line icons (stroke = currentColor) and the brand mark, in the app's understated style.
const I = ({ d, size = 16, fill }: { d: string; size?: number; fill?: boolean }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
export const PlayIcon = () => <I d="M7 4.5v15l12.5-7.5z" fill size={14} />;
export const PauseIcon = () => <I d="M6.5 4.5h4v15h-4zM13.5 4.5h4v15h-4z" fill size={14} />;
export const ChevronIcon = () => <I d="M6 9l6 6 6-6" />;
export const SwapIcon = () => <I d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5" />;
export const RestartIcon = () => <I d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3.7h3.7" />;
export const GearIcon = () => <I size={17} d="M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.6 1.2-1.8 3.1-1.9-.7a7.4 7.4 0 0 1-1.9 1.1l-.3 2h-3.6l-.3-2a7.4 7.4 0 0 1-1.9-1.1l-1.9.7-1.8-3.1 1.6-1.2a7.6 7.6 0 0 1 0-2.9L3.6 9.3l1.8-3.1 1.9.7a7.4 7.4 0 0 1 1.9-1.1l.3-2h3.6l.3 2a7.4 7.4 0 0 1 1.9 1.1l1.9-.7 1.8 3.1-1.6 1.2a7.6 7.6 0 0 1 0 2.9z" />;
export const ChartIcon = () => <I size={18} d="M5 19V11M10 19V6M15 19v-9M20 19V13" />;
export const BulbIcon = () => <I size={18} d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z" />;
export const LeafIcon = () => <I size={18} d="M5 19c0-8 5-13 14-14-.5 9-6 14-14 14zM5 19l7-7" />;

/** Arch with a voice line inside: the app's mark. */
export function Brand({ tagline = true }: { tagline?: boolean }) {
  return (
    <div className="brandmark" aria-label="Qiraat Voice Lab">
      <svg viewBox="0 0 40 40" width="38" height="38" aria-hidden>
        <defs><linearGradient id="bm-wave" x1="0" x2="1"><stop offset="0" style={{ stopColor: 'var(--t-user)' }} /><stop offset="1" style={{ stopColor: 'var(--t-wave-end)' }} /></linearGradient></defs>
        <circle className="only-vivid" cx="29.5" cy="10" r="3.2" fill="var(--t-sel)" />
        <path d="M10 34V19a10 10 0 0 1 20 0v15" fill="none" stroke="var(--t-ref)" strokeWidth="2" strokeLinecap="round" />
        <path d="M13.5 25 Q16 21 18.5 25 T23.5 25 T27 25" fill="none" stroke="url(#bm-wave)" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <span><b>Qiraat Voice Lab</b>{tagline && <small>Listen · Learn · Improve</small>}</span>
    </div>
  );
}
