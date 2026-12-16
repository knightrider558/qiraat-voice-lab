// What the main chart draws on top of the two voice lines. The lines, the time axis and the phrase lane are always shown.

export interface ChartLayers {
  tooltips: boolean;  // hover card with Hz, note and how you did; tips on insight markers and phrases
  current: boolean;   // the note sounding now (lit box, progress fill, dark name tag) and the shading over the current phrase
  notes: boolean;     // a box for every note the reciter holds
  labels: boolean;    // note names and, after a take, ✓ or how far off (▲▼ peaks when note boxes are off)
  holds: boolean;     // brackets over held notes with their length and steadiness
  registers: boolean; // high / low voice bands
  compare: boolean;   // shading where your line is above or below the reciter's
  markers: boolean;   // insight markers above the chart
  loudness: boolean;  // loudness lane under the chart
  profile: boolean;   // time at pitch, at the right
}
export type LayerKey = keyof ChartLayers;

export const ALL_LAYERS: ChartLayers = { tooltips: true, current: true, notes: true, labels: true, holds: true, registers: true, compare: true, markers: true, loudness: true, profile: true };
/**
 * Guided practice (the default): the two voices on one timeline, the phrases, where you are now, and soft shading where
 * your line is above or below the reciter's. Detailed practice adds the note boxes and names, held-note brackets, the
 * high / low voice bands, the loudness lane and the time-at-pitch outline. Explore details (Hz, confidence, spectrogram)
 * is a separate view.
 */
export const GUIDED: ChartLayers = { tooltips: true, current: true, notes: false, labels: false, holds: false, registers: false, compare: true, markers: true, loudness: false, profile: false };
export const DETAILED: ChartLayers = ALL_LAYERS;
export type ViewLevel = 'guided' | 'detailed' | 'custom';
export const levelOf = (l: ChartLayers): ViewLevel => { const same = (p: ChartLayers) => (Object.keys(p) as LayerKey[]).every(k => p[k] === l[k]); return same(GUIDED) ? 'guided' : same(DETAILED) ? 'detailed' : 'custom'; };
export const VOICES_ONLY: ChartLayers = { tooltips: false, current: false, notes: false, labels: false, holds: false, registers: false, compare: false, markers: false, loudness: false, profile: false };

export const LAYER_GROUPS: { title: string; items: { key: LayerKey; label: string; hint: string }[] }[] = [
  { title: 'Hover and highlight', items: [
    { key: 'tooltips', label: 'Hover details', hint: 'the card with Hz, note and how you did; tips on markers and phrases' },
    { key: 'current', label: 'Current note and phrase', hint: 'the note sounding now, lit up with its name tag, and the shading over the phrase being played' },
  ] },
  { title: 'Notes', items: [
    { key: 'notes', label: 'Note boxes', hint: 'a box for every note the reciter holds' },
    { key: 'labels', label: 'Note names and results', hint: 'D3, F♯3… and after a take ✓ or +0.8 / −0.5' },
    { key: 'holds', label: 'Held-note brackets', hint: 'length and whether the voice stayed steady' },
  ] },
  { title: 'Around the voices', items: [
    { key: 'registers', label: 'High and low voice bands', hint: 'the warm and cool bands' },
    { key: 'compare', label: 'Higher / lower shading', hint: 'where your line is above or below the reciter’s' },
    { key: 'markers', label: 'Insight markers', hint: 'the dots above the chart' },
    { key: 'loudness', label: 'Loudness lane', hint: 'under the chart' },
    { key: 'profile', label: 'Time at pitch', hint: 'the outline at the right, with the resting pitches' },
  ] },
];

const KEY = 'qvl.chartLayers.v1';
export function loadLayers(): ChartLayers {
  // a saved choice is kept as it was; a first visit starts in guided practice
  try { const raw = localStorage.getItem(KEY); if (!raw) return { ...GUIDED }; const s = JSON.parse(raw); const out = { ...ALL_LAYERS }; for (const k of Object.keys(ALL_LAYERS) as LayerKey[]) if (typeof s[k] === 'boolean') out[k] = s[k]; return out; }
  catch { return { ...GUIDED }; }
}
export function saveLayers(l: ChartLayers) { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch { /* storage unavailable */ } }
