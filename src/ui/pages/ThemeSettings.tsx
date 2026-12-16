import React from 'react';
import { THEMES, ThemeId, ThemeChoice, ThemePicks, Theme, DEFAULT_THEME, buildTheme, rgba } from '../theme';
import { CheckIcon, UndoIcon } from '../studio/icons';

const PICKS: { key: keyof ThemePicks; label: string; hint: string }[] = [
  { key: 'ref', label: 'Reciter', hint: 'The reciter\'s line on the chart, and "close"' },
  { key: 'user', label: 'You', hint: 'Your line on the chart, the record button, and "practise"' },
  { key: 'sel', label: 'Highlight', hint: 'The part you select to practise' },
  { key: 'primary', label: 'Buttons', hint: 'Main buttons and links' },
];

/** A tiny picture of the studio in a theme's colours: voice bands, the highlight, both lines and the buttons. */
export function ThemePreview({ t }: { t: Theme }) {
  return (
    <svg viewBox="0 0 200 96" className="theme-preview" aria-hidden>
      <rect width="200" height="96" fill={t.bg} />
      <rect x="8" y="8" width="184" height="80" rx="9" fill={t.canvas} stroke={t.line} />
      <rect x="14" y="15" width="172" height="10" rx="2" fill={rgba(t.hi, 0.18)} />
      <rect x="14" y="54" width="172" height="12" rx="2" fill={rgba(t.lo, 0.12)} />
      <rect x="100" y="15" width="44" height="52" fill={rgba(t.sel, Math.max(0.3, t.selA1))} />
      {[34, 44].map(y => <line key={y} x1="14" x2="186" y1={y} y2={y} stroke={t.grid} strokeWidth="1" />)}
      <path d="M14 52 C30 52 34 30 50 30 S70 46 86 44 S110 24 126 26 S160 50 186 40" fill="none" stroke={t.ref} strokeWidth="2.4" strokeLinecap="round" />
      <path d="M14 56 C30 56 36 37 52 35 S72 51 88 50 S112 31 128 33 S160 55 186 47" fill="none" stroke={t.user} strokeWidth="2" strokeLinecap="round" />
      <rect x="14" y="72" width="42" height="10" rx="5" fill={t.primary} />
      <rect x="61" y="72" width="22" height="10" rx="5" fill={t.stone} />
      <circle cx="178" cy="77" r="6" fill={t.user} />
    </svg>
  );
}

/** Settings → Look: ready-made themes (each a live preview), and your own colours as one row of dots. */
export function ThemeSettings({ choice, set }: { choice: ThemeChoice; set: (c: ThemeChoice) => void }) {
  const t = buildTheme(choice); const custom = Object.keys(choice.picks).length > 0;
  return (
    <div className="theme-settings" data-testid="theme-settings">
      <div className="sgroup">
        <div className="sgroup-head"><b>Theme</b><span>A look for the whole app. It changes straight away.</span></div>
        <div className="theme-list" role="radiogroup" aria-label="Colour theme">
          {(Object.keys(THEMES) as ThemeId[]).map(id => {
            const on = choice.id === id; const th = on ? t : THEMES[id].t; // the chosen theme shows your own colours too
            return <button key={id} role="radio" aria-checked={on} className={`theme-opt ${on ? 'on' : ''}`} onClick={() => set({ id, picks: choice.picks })} data-testid={`theme-${id}`}>
              <ThemePreview t={th} />
              <span className="theme-name"><b>{THEMES[id].name}</b>{id === DEFAULT_THEME && <em>Default</em>}{on && <i className="tick" aria-hidden><CheckIcon /></i>}</span>
              <small>{THEMES[id].note}</small>
            </button>;
          })}
        </div>
      </div>
      <div className="sgroup">
        <div className="sgroup-head"><b>Your own colours</b><span>Tap a dot to choose any colour. Darker shades for text are worked out for you, so words stay easy to read.</span>
          {custom && <button className="mini-reset" onClick={() => set({ id: choice.id, picks: {} })} data-testid="theme-clear-picks"><UndoIcon /> Theme colours</button>}</div>
        <div className="dot-picks">
          {PICKS.map(p => {
            const val = choice.picks[p.key] ?? (p.key === 'ref' ? t.ref : p.key === 'user' ? t.user : p.key === 'sel' ? t.sel : t.primary);
            const mine = !!choice.picks[p.key];
            return <div key={p.key} className={`dot-pick ${mine ? 'mine' : ''}`} title={p.hint}>
              <label className="dot" style={{ background: val }}>
                <input type="color" value={val} aria-label={`${p.label} colour: ${p.hint}`} onChange={e => set({ id: choice.id, picks: { ...choice.picks, [p.key]: e.target.value } })} data-testid={`pick-${p.key}`} />
              </label>
              <b>{p.label}</b>
              {mine ? <button className="mini-reset" onClick={() => { const q = { ...choice.picks }; delete q[p.key]; set({ id: choice.id, picks: q }); }} aria-label={`Use the theme's colour for ${p.label}`}><UndoIcon /> theme</button>
                : <small>{p.hint.split(',')[0]}</small>}
            </div>;
          })}
        </div>
      </div>
    </div>
  );
}
