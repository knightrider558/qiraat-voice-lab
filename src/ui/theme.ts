// Colour themes. Every colour in the app comes from here: the pages through CSS variables (set on <html>), the canvas
// charts by reading `T` when they draw. Ready-made themes (Natural is the default), plus the learner's own picks for
// the reciter's line, their own line, the highlight and the buttons, from which readable shades are worked out.

export interface Theme {
  // surfaces and inks
  bg: string; paper: string; canvas: string; sunken: string; stone: string; line: string; line2: string; grid: string;
  ink: string; ink2: string; inkSoft: string; muted: string; faint: string; neutral: string; shadow: string;
  // buttons and links (white text on them)
  primary: string; primary2: string; primaryDeep: string;
  // the reciter (and "close" / "on pitch")
  ref: string; refSoft: string; refBg: string; refText: string; midText: string; good: string; goodLine: string;
  // you (and "practise" / "higher")
  user: string; userBand: string; user2: string; userText: string; userDeep: string; userDark: string; userSoft: string; warn: string; warnLine: string;
  // high voice and current note; low voice and "lower"
  hi: string; hiLine: string; hiText: string; hiSoft: string; accent: string; accentText: string;
  lo: string; loLine: string; loText: string;
  // the selected passage
  sel: string; selSoft: string; selA1: number; selA2: number;
  // insight markers
  mMatch: string; mHigher: string; mLower: string; mTransition: string; mSustained: string; mPhrase: string; mNoisy: string;
  // decoration: gradients and glows are only used by vivid themes
  vivid: boolean; waveEnd: string; ringEnd: string; ringTrack: string;
}

/** The original look: soft cream, warm stone, olive and sage, muted terracotta. */
export const NATURAL: Theme = {
  bg: '#f7f5ef', paper: '#fcfaf6', canvas: '#fbf9f4', sunken: '#f5f0e8', stone: '#f0ece4', line: '#e8e3d9', line2: '#d8d1c4', grid: '#ece6db',
  ink: '#34372f', ink2: '#4d5045', inkSoft: '#4a4d41', muted: '#77756a', faint: '#a39f92', neutral: '#78705a', shadow: '#3c3423',
  primary: '#68764f', primary2: '#56633f', primaryDeep: '#414a35',
  ref: '#68764f', refSoft: '#a0ac91', refBg: '#e6eadf', refText: '#46663e', midText: '#4f5c33', good: '#5b7a50', goodLine: '#5f8455',
  user: '#b87960', userBand: '#c68b72', user2: '#a8684f', userText: '#9a5235', userDeep: '#9a5c45', userDark: '#7a4330', userSoft: '#f4e6de', warn: '#a85a40', warnLine: '#b5573f',
  hi: '#cda050', hiLine: '#aa8034', hiText: '#8a6626', hiSoft: '#f6eedd', accent: '#8c7a55', accentText: '#9a7a3c',
  lo: '#7d8aa0', loLine: '#5f6f8a', loText: '#4f5e78',
  sel: '#a0ac91', selSoft: '#f5f0e8', selA1: 0.22, selA2: 0.05,
  mMatch: '#7e9a72', mHigher: '#c0714f', mLower: '#7d8aa0', mTransition: '#c39a4f', mSustained: '#9c86a6', mPhrase: '#6e9a96', mNoisy: '#a9a296',
  vivid: false, waveEnd: '#b87960', ringEnd: '#68764f', ringTrack: '#e8e3d9',
};

/** Coral, amber, butter and mint (deeper steps where colour must be read on white; chart pairs checked for colour blindness). */
export const BRIGHT: Theme = {
  bg: '#fffbf3', paper: '#ffffff', canvas: '#ffffff', sunken: '#fbf6eb', stone: '#f5efe2', line: '#ece4d3', line2: '#ddd2bc', grid: '#f0eadd',
  ink: '#17322f', ink2: '#33504c', inkSoft: '#17322f', muted: '#5f716d', faint: '#94a29e', neutral: '#5f716d', shadow: '#48381c',
  primary: '#0b8170', primary2: '#0a6a5c', primaryDeep: '#0b5148',
  ref: '#0e9a85', refSoft: '#90dcca', refBg: '#e3f6f0', refText: '#0a6a5c', midText: '#0a6a5c', good: '#0a6a5c', goodLine: '#0e9a85',
  user: '#e65747', userBand: '#ee8578', user2: '#cc4434', userText: '#a8362a', userDeep: '#a8362a', userDark: '#8f2e23', userSoft: '#ffede9', warn: '#a8362a', warnLine: '#cc4434',
  hi: '#f5c46b', hiLine: '#e5a63a', hiText: '#966312', hiSoft: '#fff3d9', accent: '#e5a63a', accentText: '#966312',
  lo: '#4a97e8', loLine: '#2c6cb8', loText: '#2c6cb8',
  sel: '#faeb95', selSoft: '#fffae0', selA1: 0.62, selA2: 0.18,
  mMatch: '#0e9a85', mHigher: '#e65747', mLower: '#4a97e8', mTransition: '#7046ae', mSustained: '#7046ae', mPhrase: '#7046ae', mNoisy: '#94a29e',
  vivid: true, waveEnd: '#f5c46b', ringEnd: '#5cc4ae', ringTrack: '#fffae0',
};

/** Calm blues and soft greys, with warm orange for your voice (blue / orange stays apart for colour-blind readers). */
export const OCEAN: Theme = {
  bg: '#f4f7fa', paper: '#fbfcfe', canvas: '#fbfcfe', sunken: '#eef2f7', stone: '#eaeff5', line: '#dfe6ee', line2: '#c9d3df', grid: '#e4eaf1',
  ink: '#1d2b3a', ink2: '#364657', inkSoft: '#364657', muted: '#5b6b7d', faint: '#97a4b4', neutral: '#5b6b7d', shadow: '#1e2a3a',
  primary: '#2b5f9e', primary2: '#244f84', primaryDeep: '#1c3f6a',
  ref: '#2f6db5', refSoft: '#9fc3ea', refBg: '#e6effa', refText: '#245592', midText: '#245592', good: '#245592', goodLine: '#2f6db5',
  user: '#d86b2c', userBand: '#e9a176', user2: '#c25e22', userText: '#a24f1d', userDeep: '#a24f1d', userDark: '#83401a', userSoft: '#fcefe5', warn: '#a24f1d', warnLine: '#c9652b',
  hi: '#e8b04a', hiLine: '#c99227', hiText: '#8a6212', hiSoft: '#fbf1dc', accent: '#c99227', accentText: '#8a6212',
  lo: '#56b8d6', loLine: '#2b87a8', loText: '#1f6f8c',
  sel: '#bfe0f7', selSoft: '#eef6fc', selA1: 0.55, selA2: 0.15,
  mMatch: '#2f6db5', mHigher: '#d86b2c', mLower: '#56b8d6', mTransition: '#8a3f8f', mSustained: '#8a3f8f', mPhrase: '#8a3f8f', mNoisy: '#97a4b4',
  vivid: false, waveEnd: '#d86b2c', ringEnd: '#2f6db5', ringTrack: '#dfe6ee',
};

export const THEMES = { natural: { name: 'Natural', note: 'Cream, olive and terracotta: the original look', t: NATURAL },
  bright: { name: 'Bright', note: 'Coral, amber, butter and mint', t: BRIGHT },
  ocean: { name: 'Ocean', note: 'Calm blues with a warm orange for your voice', t: OCEAN } } as const;
export type ThemeId = keyof typeof THEMES;
export const DEFAULT_THEME: ThemeId = 'natural';

/** The learner's own colours, laid over a ready-made theme. Any of them may be left out. */
export interface ThemePicks { ref?: string; user?: string; sel?: string; primary?: string; }
export interface ThemeChoice { id: ThemeId; picks: ThemePicks; }

// ------------------------------------------------------------------ colour arithmetic
const rgbOf = (h: string) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const hexOf = (c: number[]) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
/** Mix `a` toward `b` by `f` (0 = a, 1 = b). */
export const mix = (a: string, b: string, f: number) => { const x = rgbOf(a), y = rgbOf(b); return hexOf(x.map((v, i) => v + (y[i] - v) * f)); };
const lum = (h: string) => { const c = rgbOf(h).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
/** WCAG contrast ratio of two colours. */
export const contrast = (a: string, b: string) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** The colour, darkened toward `ink` just enough to reach `min` contrast on `on`. */
export function readable(c: string, on: string, min: number, ink = '#000000') {
  let out = c; for (let f = 0; f <= 1 && contrast(out, on) < min; f += 0.04) out = mix(c, ink, f); return out;
}
export const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s);

/** A ready-made theme with the learner's picks applied: each pick sets its whole family, with readable steps. */
export function buildTheme(choice: ThemeChoice): Theme {
  const base = THEMES[choice.id]?.t ?? NATURAL, p = choice.picks ?? {}; const t: Theme = { ...base };
  const on = t.paper, ink = t.ink;
  if (isHex(p.ref)) {
    const r = p.ref; t.ref = t.goodLine = t.mMatch = t.ringEnd = readable(r, t.canvas, 3, ink);
    t.refSoft = mix(r, on, 0.45); t.refBg = mix(r, on, 0.86); t.refText = t.midText = t.good = readable(r, on, 4.6, ink);
  }
  if (isHex(p.user)) {
    const u = p.user; t.user = t.mHigher = t.waveEnd = readable(u, t.canvas, 3, ink); t.userBand = mix(u, on, 0.3); t.user2 = t.warnLine = mix(t.user, ink, 0.12);
    t.userText = t.userDeep = t.warn = readable(u, on, 4.6, ink); t.userDark = readable(u, on, 7, ink); t.userSoft = mix(u, on, 0.88);
  }
  if (isHex(p.sel)) { t.sel = p.sel; t.selSoft = mix(p.sel, on, 0.8); t.selA1 = 0.5; t.selA2 = 0.14; }
  if (isHex(p.primary)) { t.primary = readable(p.primary, '#ffffff', 4.6, ink); t.primary2 = mix(t.primary, ink, 0.18); t.primaryDeep = mix(t.primary, ink, 0.34); }
  return t;
}

// ------------------------------------------------------------------ the live theme
/** The theme in use. Canvas code reads it while drawing, so a change shows on the next frame. */
export const T: Theme = { ...NATURAL };
const listeners = new Set<() => void>();
/** Run `fn` whenever the theme changes (returns an unsubscribe function). */
export function onTheme(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

/** `#RRGGBB` + alpha → `rgba(r,g,b,a)` for canvas fills. */
export function rgba(hex: string, a: number) { const [r, g, b] = rgbOf(hex); return `rgba(${r},${g},${b},${a})`; }

const cssName = (k: string) => '--t-' + k.replace(/[A-Z0-9]/g, m => '-' + m.toLowerCase());
/** CSS variables for a theme: `--t-user: #…` and `--t-user-rgb: r,g,b` for every colour. */
export function cssVars(t: Theme): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) {
    if (typeof v === 'string') { out[cssName(k)] = v; out[cssName(k) + '-rgb'] = rgbOf(v).join(','); }
    else if (typeof v === 'number') out[cssName(k)] = String(v);
  }
  return out;
}

const KEY = 'qvl.theme';
export function loadThemeChoice(): ThemeChoice {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (raw && raw.id in THEMES) { const picks: ThemePicks = {}; for (const k of ['ref', 'user', 'sel', 'primary'] as const) if (isHex(raw.picks?.[k])) picks[k] = raw.picks[k]; return { id: raw.id, picks }; }
  } catch { /* storage unavailable */ }
  return { id: DEFAULT_THEME, picks: {} };
}

/** Make `choice` the live theme: CSS variables on <html>, `T` for the charts, the browser's theme colour; and remember it. */
export function applyTheme(choice: ThemeChoice, save = true) {
  const t = buildTheme(choice); Object.assign(T, t);
  if (typeof document !== 'undefined') {
    const root = document.documentElement; for (const [k, v] of Object.entries(cssVars(t))) root.style.setProperty(k, v);
    root.toggleAttribute('data-vivid', t.vivid);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', t.bg);
  }
  if (save) try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch { /* storage unavailable */ }
  listeners.forEach(fn => fn());
  return t;
}
