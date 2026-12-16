import React, { useEffect, useRef, useState } from 'react';
import { ALL_LAYERS, ChartLayers, LAYER_GROUPS, LayerKey, VOICES_ONLY } from './layers';

/** "Show ▾": a menu of checkboxes for everything the chart draws around the two voice lines. */
export function LayersMenu({ layers, onChange, showCount = true }: { layers: ChartLayers; onChange: (l: ChartLayers) => void; showCount?: boolean }) {
  const [open, setOpen] = useState(false); const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  const hidden = (Object.keys(ALL_LAYERS) as LayerKey[]).filter(k => !layers[k]).length;
  return <div className="layers" ref={box}>
    <button className={`howto-btn ${open || (showCount && hidden) ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="true" data-testid="layers-btn"
      title="Show or hide the hover details, the current-note highlight, note boxes and the other layers of the chart">
      Show{showCount && hidden ? ` · ${hidden} hidden` : ''} <span aria-hidden="true">▾</span>
    </button>
    {open && <div className="layers-menu" role="group" aria-label="Show on the chart" data-testid="layers-menu">
      {LAYER_GROUPS.map(g => <fieldset key={g.title}>
        <legend>{g.title}</legend>
        {g.items.map(it => <label key={it.key} className="layer-opt">
          <input type="checkbox" checked={layers[it.key]} onChange={e => onChange({ ...layers, [it.key]: e.target.checked })} data-testid={`layer-${it.key}`} />
          <span><b>{it.label}</b><small>{it.hint}</small></span>
        </label>)}
      </fieldset>)}
      <div className="layers-actions">
        <button className="text-btn" onClick={() => onChange({ ...ALL_LAYERS })}>Show all</button>
        <button className="text-btn" onClick={() => onChange({ ...VOICES_ONLY })} title="Only the two voice lines, the time axis and the phrases">Just the voices</button>
      </div>
    </div>}
  </div>;
}
