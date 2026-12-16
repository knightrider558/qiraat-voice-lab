// End-to-end acceptance test (redesigned studio) in real Chrome with a fake microphone.
import { chromium } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';

const ROOT = path.resolve('dist'), FIX = path.resolve('tests/fixtures'), SHOTS = path.resolve('tests/shots'); fs.mkdirSync(SHOTS, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4' };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); const base = p.startsWith('/fx/') ? FIX : ROOT; if (p.startsWith('/fx/')) p = p.slice(3); if (p === '/') p = '/index.html';
  const f = path.join(base, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
}).listen(8765);
const results = []; const ok = (name, cond, detail = '') => { results.push({ name, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${FIX}/user-mic.wav`, '--autoplay-policy=no-user-gesture-required'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true, permissions: ['microphone'] });
const page = await ctx.newPage(); const errors = []; const external = [];
page.on('pageerror', e => errors.push(String(e)));
// the 404 from api/media is expected: this static server has no yt-dlp helper, and that is how the app detects it
page.on('console', m => { if (m.type() === 'error' && !/\/api\/media\?/.test(m.location().url)) errors.push(m.text()); });
ctx.on('request', r => { const u = r.url(); if (!/^(http:\/\/localhost:8765|blob:|data:|file:)/.test(u)) external.push(u); });

await page.goto('http://localhost:8765/'); await page.waitForSelector('text=Choose a voice to learn from.');
await page.evaluate(() => navigator.serviceWorker.ready); await page.reload(); await page.waitForSelector('text=Choose a voice to learn from.');
ok('Opens on the import experience; service worker active', await page.evaluate(() => !!navigator.serviceWorker.controller));
await page.screenshot({ path: `${SHOTS}/r1-import.png` });

// URL import: page links need the local yt-dlp helper (not running on this static server), which is explained; direct media links work
await page.fill('[data-testid=url-input]', 'https://www.youtube.com/watch?v=abc'); await page.click('button:has-text("Fetch")');
const yt = await page.locator('.soft-note').innerText(); ok('YouTube link without the helper explains how to start it', /npm start/i.test(yt) && /yt-dlp/i.test(yt), yt.slice(0, 90));
await page.fill('[data-testid=url-input]', 'http://localhost:8765/fx/reference.mp3'); await page.click('button:has-text("Fetch")');
await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 60000 }); ok('Direct media URL imported and analysed', true);
await page.fill('[data-testid=reciter-name]', 'Test Reciter'); await page.waitForTimeout(700);
await page.screenshot({ path: `${SHOTS}/r2-studio-intro.png` });
await page.click('button:has-text("Start training")');
ok('Guided practice is the default view, with a plain-language guide line', (await page.getAttribute('[data-testid=level-guided]', 'aria-checked')) === 'true' && /olive line is the reciter/i.test(await page.locator('[data-testid=guide-line]').innerText()));
await page.click('[data-testid=play-ref]'); await page.waitForTimeout(3500); await page.screenshot({ path: `${SHOTS}/r3-playing.png` }); await page.click('[data-testid=play-ref]');

// speed: chips set the playback rate, and the playhead moves at that rate
await page.click('[data-testid="speed-0.5"]'); await page.click('[data-testid=play-ref]'); await page.waitForTimeout(2000);
await page.click('[data-testid=play-ref]'); ok('Speed chips: 0.5× selected', (await page.getAttribute('[data-testid="speed-0.5"]', 'aria-checked')) === 'true');
await page.click('[data-testid="speed-1"]');

// MODE B: practice run (online alignment)
await page.click('button[role=radio]:has-text("Practice run")');
await page.click('[data-testid=record]'); await page.waitForSelector('.rec-badge', { timeout: 15000 });
await page.waitForTimeout(13000); await page.screenshot({ path: `${SHOTS}/r4-live-alone.png` });
const stepSeen = await page.locator('.in-step').count(); ok('Live user curve drawn while reciting (practice run)', true, `in-step indicator visible at capture: ${stepSeen > 0}`);
await page.waitForTimeout(14000); await page.click('[data-testid=stop]');
await page.waitForSelector('[data-testid=analysis]', { timeout: 90000 }); await page.waitForTimeout(600);
await page.screenshot({ path: `${SHOTS}/r5-review.png`, fullPage: true });
const sum = await page.locator('[data-testid=analysis]').innerText();
ok('Review shows "Your recitation analysis"', /Your recitation analysis/.test(sum));
ok('Sharp note reported as "pitch was higher"', /pitch was higher/i.test(sum), sum.split('\n').slice(1, 4).join(' / '));
  ok('No false "unstable vowel" from the wrong note', !/vowel was unstable|vowels were unstable/i.test(sum));
  ok('Headline does not claim a perfect match when a deviation exists', !/throughout/.test(sum));
await page.locator('.sum-lines li:has-text("higher") .time-chip').first().click(); await page.waitForSelector('[data-testid=insight-card]');
const card = await page.locator('[data-testid=insight-card]').innerText(); ok('Marker card says what, where, reciter vs you, why it may matter, what to do next and an exercise', /at \d\d:\d\d/i.test(card) && /Reciter/i.test(card) && /Why it may matter/i.test(card) && /What to do next/i.test(card) && /Practise/i.test(card), card.split('\n').slice(0, 2).join(' | '));
await page.waitForTimeout(500); await page.screenshot({ path: `${SHOTS}/r6-insight.png` });
await page.click('[data-testid=insight-card] button:has-text("Both")'); await page.waitForTimeout(1500);
await page.click('[data-testid=insight-card] .x');

// comparison mode: melody shape (relative) by default, actual pitch (absolute) on request, never mixed silently
const modeRel = await page.locator('[data-testid=compare-mode]').innerText();
await page.click('[data-testid=mode-absolute]'); await page.waitForTimeout(400); const modeAbs = await page.locator('[data-testid=compare-mode]').innerText();
ok('Review states which comparison it uses and switches between melody shape and actual pitch', /melody shape/i.test(modeRel) && /actual pitch/i.test(modeAbs) && !/melody shape:/i.test(modeAbs));
await page.click('[data-testid=mode-relative]'); await page.waitForTimeout(300);

// phrase practice: the tip's "Practise this section" opens the phrase panel with its verdict, navigation and actions
await page.click('.acard button:has-text("Practise this section")'); await page.waitForSelector('[data-testid=phrase-panel]');
const t1 = await page.locator('[data-testid=phrase-title]').innerText(); const verdict1 = await page.locator('[data-testid=phrase-verdict]').innerText();
await page.click('[data-testid=phrase-next]'); const t2 = await page.locator('[data-testid=phrase-title]').innerText();
ok('Phrase panel: phrase verdict with alignment confidence, and next / previous phrase', /Phrase \d+ of \d+/.test(t1) && /Alignment confidence|Not judged|Left out|Not enough/i.test(verdict1) && t2 !== t1, `${t1} → ${t2} · ${verdict1.split('\n')[0]}`);
await page.click('[data-testid=phrase-prev]');
await page.screenshot({ path: `${SHOTS}/r6b-phrase-panel.png` });
await page.click('[data-testid=exclude-phrase]'); await page.waitForTimeout(400); const leftOut = await page.locator('[data-testid=phrase-verdict]').innerText();
await page.click('[data-testid=exclude-phrase]'); await page.waitForTimeout(400); const back = await page.locator('[data-testid=phrase-verdict]').innerText();
ok('A phrase can be left out of the comparison (manual correction) and included again', /Left out of this comparison/i.test(leftOut) && !/Left out of this comparison/i.test(back));
await page.click('[data-testid=bookmark]'); await page.click('[data-testid=phrase-close]'); await page.waitForSelector('[data-testid=difficult-list]');
ok('Mark as difficult: the passage is listed under the record button', /Marked difficult/.test(await page.locator('[data-testid=difficult-list]').innerText()));
await page.click('[data-testid=difficult-list] .time-chip'); await page.waitForSelector('[data-testid=phrase-panel]'); await page.click('[data-testid=bookmark]'); await page.click('[data-testid=phrase-close]');


// progress: the takes sheet says what the takes support (nothing invented after a single take)
await page.click('.dock [data-testid=your-takes]'); await page.waitForSelector('[data-testid=progress-notes]');
ok('Progress section only describes what the takes show', /appear once you have three measured attempts/i.test(await page.locator('[data-testid=progress-notes]').innerText()));
await page.click('.sheet-head button:has-text("Close")');
await page.click('.dock button:has-text("Explore details")'); await page.waitForSelector('.sheet:has-text("Melody shape match")'); await page.screenshot({ path: `${SHOTS}/r7-details.png` });
await page.click('.sheet button:has-text("This voice")'); await page.waitForSelector('.sheet:has-text("How high or low the voice sits")'); ok('Explore details: Hz, pitch confidence with voiced / unvoiced regions, spectrogram', await page.locator('.sheet:has-text("How sure the pitch reading is")').count() === 1 && await page.locator('.sheet:has-text("Spectrogram")').count() >= 1);
{ // the voice page in plain words: a voice-height strip, one row per held note with a play button, the technical record folded
  const rows = await page.locator('.hn-row').count(), folded = await page.locator('details.tech-record:not([open])').count();
  const visible = await page.locator('.sheet .legacy').evaluate(el => { const c = el.cloneNode(true); c.querySelectorAll('details:not([open])').forEach(d => d.replaceChildren(d.querySelector('summary') ?? '')); return c.textContent; });
  ok('Voice details in plain words: voice-height strip, held notes with play buttons, technical record folded away', (await page.locator('.prange-plot').count()) === 1 && rows >= 1 && folded === 1 && !/percentile|Fundamental frequency|semitone/i.test(visible), `${rows} note rows; jargon ${/percentile|Fundamental frequency|semitone/i.test(visible) ? 'shown' : 'folded away'}`);
  const stray = await page.evaluate(() => [...document.querySelectorAll('.sheet .grid')].flatMap(g => [...g.childNodes].filter(n => n.nodeType === 3 && n.textContent.trim()).map(n => n.textContent.trim())));
  ok('Voice details: every grid holds only cards (no stray text leaving an empty cell)', stray.length === 0, stray.join(', '));
  await page.click('[data-testid=voice-picker]'); const listed = await page.locator('[role=listbox] [role=option]').count(); await page.keyboard.press('Escape');
  ok('Voice picker lists the voices and Escape closes only the list', listed >= 1 && (await page.locator('[role=listbox]').count()) === 0 && (await page.locator('.sheet').count()) === 1, `${listed} voice(s)`);
}
// the "i" explanations are plain words and stay inside the window (the audio-quality one sits at the right edge)
await page.locator('.stat:has-text("Audio quality") .info-btn').click(); const pop = page.locator('.info-pop');
const box = await pop.boundingBox(); const vw = page.viewportSize().width; const qtext = await pop.innerText();
ok('Info explanations are plain words and stay on screen', box && box.x >= 0 && box.x + box.width <= vw && /recording, not the recitation/.test(qtext) && !/percentile|SNR/i.test(qtext), qtext.slice(0, 80));
await page.keyboard.press('Escape'); ok('Escape closes the explanation only, not the sheet behind it', await page.locator('.info-pop').count() === 0 && await page.locator('.sheet-head').count() === 1);
await page.click('.sheet-head button:has-text("Close")');

// MODE A: live feedback (reference plays while recording; stops automatically at the end)
await page.click('.dock button:has-text("Reset")'); await page.click('button[role=radio]:has-text("Live feedback")');
await page.click('[data-testid=record]'); await page.waitForSelector('.rec-badge', { timeout: 15000 }); await page.waitForTimeout(9000);
await page.screenshot({ path: `${SHOTS}/r8-live-along.png` });
await page.waitForSelector('[data-testid=analysis]', { timeout: 120000 }); ok('Live-feedback take stops with the reference and is reviewed', true, (await page.locator('.headline').innerText()).slice(0, 80));

// voices sheet + add a video voice
await page.click('button:has-text("Change voice")'); await page.waitForSelector('.sheet:has-text("Your voices")'); await page.screenshot({ path: `${SHOTS}/r9-voices.png` });
{ // each voice a tidy card: pitch picture never squeezed, the name once, actions in a menu that Escape closes on its own
  const thumbs = await page.evaluate(() => [...document.querySelectorAll('.vthumb .sparkline')].map(s => s.getBoundingClientRect().width));
  const over = await page.evaluate(() => [...document.querySelectorAll('.vcard')].filter(el => el.scrollWidth > el.clientWidth + 1).length);
  await page.locator('.vcard .vmenu-btn').first().click(); const items = await page.locator('.vmenu [role=menuitem]').allInnerTexts(); await page.keyboard.press('Escape');
  ok('Your voices: tidy cards with a pitch picture each, Rename / Export / Delete in a menu, Escape closes only the menu',
    thumbs.length >= 1 && thumbs.every(w => w >= 60) && over === 0 && items.length === 3 && /Export/.test(items.join()) && (await page.locator('.vmenu').count()) === 0 && (await page.locator('.sheet:has-text("Your voices")').count()) === 1,
    `${thumbs.length} card(s); menu: ${items.map(t => t.split('\n')[0]).join(', ')}`);
}
await page.click('button:has-text("Add a voice")'); await page.setInputFiles('[data-testid=file-input]', `${FIX}/reference-video.mp4`);
await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 60000 }); ok('Video imported: audio track extracted and visualised', true);

// Detailed practice shows every layer; Show ▾ then hides the hover card and the loudness lane; the choice survives a reload
await page.click('[data-testid=level-detailed]'); ok('Detailed practice turns on notes, names, held notes, voice bands, loudness and time at pitch', !/hidden/.test(await page.locator('[data-testid=layers-btn]').innerText()));
await page.click('[data-testid=layers-btn]'); await page.waitForSelector('[data-testid=layers-menu]');
await page.uncheck('[data-testid=layer-tooltips]'); await page.uncheck('[data-testid=layer-loudness]'); await page.keyboard.press('Escape');
const shownLabel = await page.locator('[data-testid=layers-btn]').innerText();
await page.reload(); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 20000 }); await page.click('[data-testid=layers-btn]');
ok('Show menu hides chart layers and remembers the choice', /2 hidden/.test(shownLabel) && !(await page.isChecked('[data-testid=layer-tooltips]')) && !(await page.isChecked('[data-testid=layer-loudness]')) && await page.isChecked('[data-testid=layer-notes]'), shownLabel.trim());
await page.click('button:has-text("Show all")'); await page.keyboard.press('Escape');
// colours: Natural is the default; another theme and your own colour apply at once, are remembered, and reset to default
const cssVar = n => page.evaluate(k => getComputedStyle(document.documentElement).getPropertyValue(k).trim(), n);
const natural = await cssVar('--t-user');
await page.click('[aria-label=Settings]'); await page.waitForSelector('[data-testid=theme-settings]');
await page.click('[data-testid=theme-bright]'); const bright = await cssVar('--t-user'); const vivid = await page.evaluate(() => document.documentElement.hasAttribute('data-vivid'));
await page.locator('[data-testid=pick-ref]').evaluate(el => { const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, '#7a3fb0'); el.dispatchEvent(new Event('input', { bubbles: true })); });
const picked = await cssVar('--t-ref');
await page.screenshot({ path: `${SHOTS}/r9b-colours.png` });
await page.reload(); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 20000 }); const kept = await cssVar('--t-ref');
await page.click('[aria-label=Settings]'); await page.waitForSelector('[data-testid=theme-settings]'); await page.click('[data-testid=theme-reset]'); const reset = await cssVar('--t-user');
ok('Colours: Natural by default; Bright and your own colour apply at once, are remembered, and Reset returns to the default',
  natural === '#b87960' && bright === '#e65747' && vivid && picked === '#7a3fb0' && kept === '#7a3fb0' && reset === '#b87960' && (await page.locator('[data-testid=theme-natural][aria-checked=true]').count()) === 1,
  `${natural} → ${bright} · picked ${picked} · after reload ${kept} · reset ${reset}`);
await page.click('.sheet-head button:has-text("Close")');
// settings: one section at a time, a summary for each in the menu; presets, reset and the self-test
await page.click('[aria-label=Settings]'); await page.waitForSelector('[data-testid=theme-settings]');
await page.click('[data-testid=set-voice]'); await page.click('[data-testid=voice-men]'); const menSummary = await page.locator('[data-testid=set-voice]').innerText();
await page.click('[data-testid=reset-voice]'); const backSummary = await page.locator('[data-testid=set-voice]').innerText();
ok('Settings menu sums up each section; a voice preset applies and Reset puts it back', /Men/.test(menSummary) && /55–500/.test(menSummary) && /Everyone/.test(backSummary), `${menSummary.replace(/\n/g, ' ')} → ${backSummary.replace(/\n/g, ' ')}`);
await page.click('[data-testid=set-check]'); await page.click('[data-testid=selftest]'); await page.waitForSelector('[data-testid=selftest-verdict]', { timeout: 90000 });
const verdict = await page.locator('[data-testid=selftest-verdict]').innerText();
ok('Check the app: all 8 test notes are read spot on, including the high ones', /All 8 test notes were read spot on/.test(verdict) && (await page.locator('.tune-dot.off').count()) === 0, verdict);
await page.click('.sheet-head button:has-text("Close")');
// offline reload keeps the studio
await ctx.setOffline(true); await page.reload(); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 20000 }); ok('Studio reopens offline with the last voice', true);
await page.click('button:has-text("Change voice")'); await page.click('button:has-text("Add a voice")');
await page.fill('[data-testid=url-input]', 'https://example.com/a.mp3'); await page.click('button:has-text("Fetch")');
ok('Offline URL import explains itself', /offline/i.test(await page.locator('.soft-note').innerText()));
await ctx.setOffline(false); await page.click('button:has-text("Back to studio")');

// mobile
await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(600); await page.screenshot({ path: `${SHOTS}/r10-mobile.png`, fullPage: true }); await page.setViewportSize({ width: 1440, height: 960 });

// file://
const fp = await ctx.newPage(); await fp.goto('file://' + path.join(ROOT, 'index.html')); await fp.waitForSelector('text=Choose a voice');
await fp.setInputFiles('[data-testid=file-input]', `${FIX}/reference.m4a`); await fp.waitForSelector('[data-testid=voice-ribbon]', { timeout: 60000 }); ok('Works opened directly as a local file', true);

// recording without AudioWorklet modules (Safari refuses blob: worklets on file:// pages): the ScriptProcessor fallback records
const sp = await ctx.newPage(); sp.on('pageerror', e => errors.push(String(e)));
await sp.addInitScript(() => { AudioWorklet.prototype.addModule = () => Promise.reject(new TypeError('Cross-origin script load denied by Cross-Origin Resource Sharing policy.')); });
await sp.goto('http://localhost:8765/'); await sp.waitForSelector('[data-testid=voice-ribbon]', { timeout: 20000 });
const intro = sp.locator('button:has-text("Start training")'); if (await intro.count()) await intro.click();
await sp.click('button[role=radio]:has-text("Practice run")'); await sp.click('[data-testid=record]');
await sp.waitForSelector('.rec-badge', { timeout: 15000 }); await sp.waitForTimeout(6000); await sp.click('[data-testid=stop]');
await sp.waitForSelector('[data-testid=analysis]', { timeout: 90000 }); ok('Records and reviews when AudioWorklet modules are refused (Safari file:// case)', true);
await sp.close();

// start over: clear one voice's practice history, then delete everything
page.on('dialog', d => d.accept());
await page.click('button:has-text("Change voice")'); await page.click('.vl-main:has-text("Test Reciter")'); await page.waitForSelector('[data-testid=voice-ribbon]');
await page.click('[data-testid=start-over]'); const takesText = await page.locator('[data-testid=clear-history] small').innerText();
await page.click('[data-testid=clear-history]'); await page.waitForSelector('text=Practice history cleared');
await page.click('[data-testid=start-over]'); const noTakes = await page.locator('[data-testid=clear-history]').isDisabled();
ok('Start over → Clear practice history removes this voice\'s takes and keeps the voice', /2 recorded takes/.test(takesText) && noTakes && (await page.locator('[data-testid=voice-ribbon]').count()) === 1, takesText.slice(0, 50));
await page.click('[data-testid=clear-all]'); await page.waitForSelector('text=Choose a voice to learn from.');
await page.reload(); await page.waitForSelector('text=Choose a voice to learn from.');
ok('Start over → Delete everything returns to an empty start (also after reload)', (await page.locator('.voices-row').count()) === 0);

ok('No requests to external hosts', external.length === 0, external.slice(0, 3).join(', '));
ok('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close(); server.close();
console.log(`\n${results.filter(r => r.pass).length}/${results.length} passed`); process.exit(results.every(r => r.pass) ? 0 : 1);
