import React from 'react';

// Small line icons (stroke = currentColor) and the brand mark, in the app's understated style.
const I = ({ d, size = 16, fill, sw = 1.7 }: { d: string; size?: number; fill?: boolean; sw?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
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
// settings menu
export const PaletteIcon = () => <I size={18} d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.5-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16a5 5 0 0 0 5-5C21 6.4 17 3 12 3zM7.5 12.5h.01M9.5 8h.01M14.5 8h.01M17 11.5h.01" />;
export const MicIcon = () => <I size={18} d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M9 21h6" />;
export const TargetIcon = () => <I size={18} d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 12h.01" />;
export const BoxIcon = () => <I size={18} d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5zM4 7.5l8 4.5 8-4.5M12 12v9" />;
export const PulseIcon = () => <I size={18} d="M3 12h4l2.5-6 4 12 2.5-6H21" />;
export const InfoIcon = () => <I size={18} d="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.5M12 7.6h.01" />;
export const CheckIcon = () => <I size={14} d="M5 12.5l4.5 4.5L19 7.5" />;
export const CrossIcon = () => <I size={14} d="M6.5 6.5l11 11M17.5 6.5l-11 11" />;
export const UndoIcon = () => <I size={13} d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3.7h3.7" />;
export const PencilIcon = () => <I size={15} d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16zM13.5 6.5l4 4" />;
export const DownloadIcon = () => <I size={15} d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />;
export const TrashIcon = () => <I size={15} d="M4.5 7h15M10 11v6M14 11v6M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M9.5 7V4.5h5V7" />;
export const DotsIcon = () => <I size={18} sw={2.6} d="M5.5 12h.01M12 12h.01M18.5 12h.01" />;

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
