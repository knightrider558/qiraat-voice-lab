import React, { useState } from 'react';
import { THEMES, ThemeId, ThemeChoice, ThemePicks, DEFAULT_THEME, applyTheme, buildTheme, loadThemeChoice } from '../theme';

const PICKS: { key: keyof ThemePicks; label: string; hint: string }[] = [
  { key: 'ref', label: 'Reciter\'s line', hint: 'The reciter\'s voice on the chart, and "close"' },
  { key: 'user', label: 'Your line', hint: 'Your voice on the chart, the record button, and "practise"' },
  { key: 'sel', label: 'Highlight', hint: 'The part of the recitation you select to practise' },
  { key: 'primary', label: 'Buttons', hint: 'Main buttons and links' },
];

/** Settings → Colours: ready-made themes, the learner's own colours, and a way back to the default. */
export function ThemeSettings() {
  const [choice, setChoice] = useState<ThemeChoice>(() => loadThemeChoice());
  const set = (c: ThemeChoice) => { setChoice(c); applyTheme(c); };
  const t = buildTheme(choice); const custom = Object.keys(choice.picks).length > 0;
  const isDefault = choice.id === DEFAULT_THEME && !custom;
  return (
    <section className="card theme-settings" data-testid="theme-settings">
      <div className="card-head"><h2>Colours</h2>
        <button className="btn ghost sm" onClick={() => set({ id: DEFAULT_THEME, picks: {} })} disabled={isDefault} data-testid="theme-reset">Reset to default</button></div>
      <p className="muted small">Choose a look for the whole app. It changes straight away and is remembered in this browser.</p>
      <div className="theme-list" role="radiogroup" aria-label="Colour theme">
        {(Object.keys(THEMES) as ThemeId[]).map(id => {
          const th = THEMES[id].t, on = choice.id === id;
          return <button key={id} role="radio" aria-checked={on} className={`theme-opt ${on ? 'on' : ''}`} onClick={() => set({ id, picks: choice.picks })} data-testid={`theme-${id}`}
            style={{ background: th.paper, borderColor: on ? th.primary : th.line, color: th.ink }}>
            <span className="swatches" aria-hidden>{[th.ref, th.user, th.hi, th.sel, th.bg].map((c, k) => <i key={k} style={{ background: c }} />)}</span>
            <b>{THEMES[id].name}{id === DEFAULT_THEME ? ' (default)' : ''}</b><small style={{ color: th.muted }}>{THEMES[id].note}</small>
          </button>;
        })}
      </div>
      <h3>Your own colours {custom && <button className="text-btn" onClick={() => set({ id: choice.id, picks: {} })} data-testid="theme-clear-picks">use the theme's colours</button>}</h3>
      <p className="muted small">Pick any colour; darker shades for text are worked out so everything stays readable.</p>
      <div className="pick-grid">
        {PICKS.map(p => {
          const val = choice.picks[p.key] ?? (p.key === 'ref' ? t.ref : p.key === 'user' ? t.user : p.key === 'sel' ? t.sel : t.primary);
          return <label key={p.key} className="pick" title={p.hint}>
            <input type="color" value={val} onChange={e => set({ id: choice.id, picks: { ...choice.picks, [p.key]: e.target.value } })} data-testid={`pick-${p.key}`} />
            <span><b>{p.label}</b><small>{p.hint}</small></span>
            {choice.picks[p.key] && <button className="text-btn" onClick={() => { const q = { ...choice.picks }; delete q[p.key]; set({ id: choice.id, picks: q }); }} aria-label={`Use the theme's colour for ${p.label}`}>↺</button>}
          </label>;
        })}
      </div>
    </section>
  );
}
