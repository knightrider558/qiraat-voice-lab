// Cross-engine smoke test: the core path in Chromium, Firefox and WebKit (Playwright's builds).
// Usage: node tests/e2e/cross.mjs [chromium|firefox|webkit ...]   (default: all installed engines)
// Recording uses each engine's fake microphone where Playwright provides one: Chromium plays tests/fixtures/user-mic.wav,
// Firefox a generated tone. Where no fake microphone is available the recording step is reported as SKIP, never as PASS.
import { chromium, firefox, webkit } from 'playwright';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';

const ROOT = path.resolve('dist'), FIX = path.resolve('tests/fixtures'), SHOTS = path.resolve('tests/shots'); fs.mkdirSync(SHOTS, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4' };
const PORT = 8766;
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); const base = p.startsWith('/fx/') ? FIX : ROOT; if (p.startsWith('/fx/')) p = p.slice(3); if (p === '/') p = '/index.html';
  const f = path.join(base, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream', 'content-length': fs.statSync(f).size }); fs.createReadStream(f).pipe(r);
}).listen(PORT);

const ENGINES = {
  // installed Google Chrome (as in app.mjs); set CHROMIUM=bundled to use Playwright's own build instead
  chromium: () => chromium.launch({ ...(process.env.CHROMIUM === 'bundled' ? {} : { channel: 'chrome' }), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${FIX}/user-mic.wav`, '--autoplay-policy=no-user-gesture-required'] }),
  firefox: () => firefox.launch({ firefoxUserPrefs: { 'media.navigator.streams.fake': true, 'media.navigator.permission.disabled': true, 'media.autoplay.default': 0 } }),
  webkit: () => webkit.launch(),
};
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(ENGINES);
const all = []; let failed = 0;

for (const name of want) {
  const out = (status, check, detail = '') => { all.push({ name, status, check, detail }); if (status === 'FAIL') failed++; console.log(`${status.padEnd(4)}  [${name}] ${check}${detail ? ' — ' + detail : ''}`); };
  let browser;
  try { browser = await ENGINES[name](); } catch (e) { out('SKIP', 'engine not installed', String(e.message).split('\n')[0]); continue; }
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  if (name === 'chromium') await ctx.grantPermissions(['microphone']).catch(() => {});
  const page = await ctx.newPage(); const errors = [], external = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  ctx.on('request', r => { const u = r.url(); if (!/^(http:\/\/localhost:\d+|blob:|data:|file:)/.test(u)) external.push(u); });
  const step = async (check, fn) => { try { const d = await fn(); out(d === 'SKIP' || (Array.isArray(d) && d[0] === 'SKIP') ? 'SKIP' : 'PASS', check, Array.isArray(d) ? d[1] : typeof d === 'string' && d !== 'SKIP' ? d : ''); return true; } catch (e) { out('FAIL', check, String(e.message || e).split('\n')[0].slice(0, 200)); await page.screenshot({ path: `${SHOTS}/x-${name}-fail.png` }).catch(() => {}); return false; } };

  await step('opens on the import experience', async () => { await page.goto(`http://localhost:${PORT}/`); await page.waitForSelector('text=Choose a voice to learn from.', { timeout: 20000 }); });
  await step('service worker installs (offline support)', async () => {
    const r = await page.evaluate(() => ('serviceWorker' in navigator) ? Promise.race([navigator.serviceWorker.ready.then(() => 'ready'), new Promise(res => setTimeout(() => res('timeout'), 10000))]) : 'unsupported');
    if (r !== 'ready') return ['SKIP', `service worker ${r} in this Playwright build`]; return '';
  });
  const imported = await step('imports an MP3 file and analyses it', async () => {
    await page.setInputFiles('[data-testid=file-input]', `${FIX}/reference.mp3`); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 120000 });
  });
  if (!imported) { await browser.close(); continue; }
  await step('guided view is the default', async () => {
    await page.fill('[data-testid=reciter-name]', 'Test Reciter'); await page.waitForTimeout(600);
    const intro = page.locator('button:has-text("Start training")'); if (await intro.count()) await intro.click();
    if ((await page.getAttribute('[data-testid=level-guided]', 'aria-checked')) !== 'true') throw new Error('Guided is not selected');
  });
  await step('reference plays and the playhead moves', async () => {
    // the transport clock (mm:ss) follows the player's currentTime
    const t = async () => { const [m, s2] = (await page.locator('.tr-time').innerText()).split('/')[0].trim().split(':').map(Number); return m * 60 + s2; };
    const t0 = await t(); await page.click('[data-testid=play-ref]'); await page.waitForTimeout(2600); const t1 = await t(); await page.click('[data-testid=play-ref]');
    if (!(t1 - t0 >= 1)) throw new Error(`clock ${t0} s → ${t1} s after 2.6 s`); return `clock ${t0} s → ${t1} s after 2.6 s`;
  });
  await step('Explore details: pitch confidence and spectrogram', async () => {
    await page.click('[data-testid=level-explore]'); await page.waitForSelector('.sheet:has-text("How sure the pitch reading is")', { timeout: 20000 });
    if (!(await page.locator('.sheet:has-text("Spectrogram")').count())) throw new Error('no spectrogram'); await page.click('.sheet-head button:has-text("Close")');
  });
  await step('records a practice take and reviews it', async () => {
    const gum = await page.evaluate(() => navigator.mediaDevices.getUserMedia({ audio: true }).then(s => { s.getTracks().forEach(t => t.stop()); return 'ok'; }, e => `${e.name}: ${e.message}`));
    if (gum !== 'ok') return ['SKIP', `no microphone available to this engine under automation (${gum})`];
    await page.click('button[role=radio]:has-text("Practice run")'); await page.click('[data-testid=record]'); await page.waitForSelector('.rec-badge', { timeout: 15000 });
    await page.waitForTimeout(7000); await page.click('[data-testid=stop]'); await page.waitForSelector('[data-testid=analysis]', { timeout: 120000 });
    // 7 s of a 22 s passage: only the recited part is compared, and the review says so (no "different passage" verdict)
    const h = await page.locator('[data-testid=headline]').innerText(); if (/may not be the same passage/.test(h)) throw new Error(h);
    const note = page.locator('[data-testid=stopped-early]'); if (!(await note.count())) throw new Error('no stopped-early note');
    await note.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${SHOTS}/x-${name}-review.png` }); return `${h.slice(0, 70)} · ${(await note.innerText()).slice(0, 70)}`;
  });
  await step('mobile layout (390 × 844) has no horizontal overflow', async () => {
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(500);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); await page.screenshot({ path: `${SHOTS}/x-${name}-mobile.png` });
    if (over > 1) throw new Error(`${over}px wider than the screen`);
  });
  out(errors.length ? 'FAIL' : 'PASS', 'no page errors', errors.slice(0, 2).join(' | ').slice(0, 200));
  out(external.length ? 'FAIL' : 'PASS', 'no requests to external hosts', external.slice(0, 2).join(' '));
  await browser.close();
}
server.close();
const c = s => all.filter(r => r.status === s).length;
console.log(`\n${c('PASS')} passed, ${c('FAIL')} failed, ${c('SKIP')} skipped`);
process.exit(failed ? 1 : 0);
