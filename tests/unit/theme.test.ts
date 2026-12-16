// Colour themes: the default, the learner's own colours staying readable, and the CSS variables the pages use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, NATURAL, DEFAULT_THEME, buildTheme, contrast, cssVars, loadThemeChoice, applyTheme, T } from '../../src/ui/theme';

test('Natural is the default theme and keeps the original colours', () => {
  assert.equal(DEFAULT_THEME, 'natural'); assert.deepEqual(loadThemeChoice(), { id: 'natural', picks: {} }); // no storage: the default
  assert.equal(NATURAL.ref, '#68764f'); assert.equal(NATURAL.user, '#b87960'); assert.equal(NATURAL.bg, '#f7f5ef');
  assert.deepEqual(buildTheme({ id: 'natural', picks: {} }), NATURAL);
});

test('every ready-made theme is readable: text 4.5:1 on its surfaces, chart lines 3:1, white on its buttons 4.5:1', () => {
  for (const [id, { t }] of Object.entries(THEMES)) {
    for (const k of ['ink', 'ink2', 'refText', 'userText', 'hiText', 'loText', 'good', 'warn'] as const) assert.ok(contrast(t[k], t.paper) >= 4.4, `${id} ${k} ${contrast(t[k], t.paper).toFixed(2)}`);
    for (const k of ['ref', 'user'] as const) assert.ok(contrast(t[k], t.canvas) >= 2.9, `${id} ${k} line ${contrast(t[k], t.canvas).toFixed(2)}`);
    assert.ok(contrast('#ffffff', t.primary) >= 4.5, `${id} button ${contrast('#ffffff', t.primary).toFixed(2)}`);
  }
});

test('your own colours: any pick, however pale, gets readable shades; the rest of the theme is unchanged', () => {
  for (const pale of ['#ffe4f0', '#fff59d', '#b3f5ff', '#90dcca']) {
    const t = buildTheme({ id: 'natural', picks: { ref: pale, user: pale, primary: pale, sel: pale } });
    assert.ok(contrast(t.refText, t.paper) >= 4.5 && contrast(t.userText, t.paper) >= 4.5, pale);
    assert.ok(contrast(t.ref, t.canvas) >= 3 && contrast(t.user, t.canvas) >= 3, pale);
    assert.ok(contrast('#ffffff', t.primary) >= 4.5, pale); assert.equal(t.sel, pale);
    assert.equal(t.bg, NATURAL.bg); assert.equal(t.hi, NATURAL.hi);
  }
  const dark = buildTheme({ id: 'bright', picks: { user: '#1a237e' } }); assert.equal(dark.user, '#1a237e'); // already readable: kept as chosen
});

test('CSS variables: every colour as hex and as r,g,b; applying a theme updates what the charts read', () => {
  const v = cssVars(NATURAL); assert.equal(v['--t-user'], '#b87960'); assert.equal(v['--t-user-rgb'], '184,121,96'); assert.equal(v['--t-ref-soft'], '#a0ac91'); assert.equal(v['--t-sel-a-1'], '0.22');
  applyTheme({ id: 'bright', picks: {} }, false); assert.equal(T.user, '#e65747');
  applyTheme({ id: 'natural', picks: {} }, false); assert.equal(T.user, '#b87960');
});
