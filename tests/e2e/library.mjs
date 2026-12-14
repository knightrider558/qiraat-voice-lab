// End-to-end test of the library folder: the real app server (serve.mjs) with a temporary library, real Chrome and a
// fake microphone. Import a recitation and record a take (files appear in the folder), open the app in a fresh browser
// profile (as if its storage had been wiped: everything comes back), reopen the take, then delete it (its files go).
//   npm run build && npm run e2e:library        (CHROME=/path/to/chrome to choose the browser; FIXTURES=dir for the fixtures)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';

const FIX = path.resolve(process.env.FIXTURES || 'tests/fixtures'), LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'qvl-library-')), PORT = '8792';
const srv = spawn(process.execPath, [path.resolve('server/serve.mjs')], { env: { ...process.env, PORT, QVL_LIBRARY: LIB }, stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res, rej) => { srv.stdout.on('data', d => { if (String(d).includes('Library folder')) res(); }); srv.on('exit', c => rej(new Error(`server exited (${c})`))); });
const files = () => { const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.relative(LIB, path.join(d, e.name))])); return walk(LIB); };
const results = []; const ok = (name, cond, detail = '') => { results.push(!!cond); console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`); };

const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chrome' }), args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${FIX}/user-mic.wav`, '--autoplay-policy=no-user-gesture-required'] });
const errors = [];
const fresh = async () => { const c = await browser.newContext({ viewport: { width: 1440, height: 960 }, permissions: ['microphone'] }); const p = await c.newPage(); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); }); p.on('dialog', d => d.accept()); return p; };
try {
  let page = await fresh();
  await page.goto(`http://localhost:${PORT}/`); await page.waitForSelector('text=Choose a voice to learn from.');
  await page.setInputFiles('[data-testid=file-input]', `${FIX}/reference.mp3`); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 60000 });
  await page.click('text=Start training').catch(() => {}); await page.fill('[data-testid=reciter-name]', 'Test Reciter'); await page.waitForTimeout(1500);
  let f = files();
  ok('the imported recitation is saved as an audio file', f.some(x => x.startsWith('Recitations/') && x.endsWith('.mp3')), f.filter(x => x.startsWith('Recitations/')).join(', '));
  ok('its analysis is saved as JSON, with later edits', f.some(x => x.startsWith('data/profiles/') && fs.readFileSync(path.join(LIB, x), 'utf8').includes('"Test Reciter"')));
  await page.click('button[role=radio]:has-text("Practice run")'); await page.click('[data-testid=record]'); await page.waitForSelector('.rec-badge', { timeout: 15000 });
  await page.waitForTimeout(9000); await page.click('[data-testid=stop]'); await page.waitForSelector('[data-testid=analysis]', { timeout: 60000 }); await page.waitForTimeout(2000);
  f = files();
  ok('the take is saved as a WAV file', f.some(x => x.startsWith('My takes/') && x.endsWith('.wav')), f.filter(x => x.startsWith('My takes/')).join(', '));
  ok('the session is saved as JSON', f.filter(x => x.startsWith('data/sessions/')).length === 1);
  await page.context().close();

  page = await fresh(); // browser storage gone: the folder brings everything back
  await page.goto(`http://localhost:${PORT}/`); await page.waitForSelector('[data-testid=voice-ribbon]', { timeout: 30000 });
  ok('the voice is restored from the folder', true);
  ok('a message says what was restored', await page.waitForSelector('.toast:has-text("Restored")', { timeout: 5000 }).then(() => true, () => false));
  await page.click('[data-testid=your-takes]'); await page.waitForSelector('[data-testid=take-list] li');
  ok('the take is listed under Your takes', (await page.locator('[data-testid=take-list] li').count()) === 1);
  ok('the sheet says where things are saved', (await page.locator('[data-testid=library-note]').innerText()).includes(path.basename(LIB)));
  await page.click('.tl-main'); await page.waitForSelector('[data-testid=analysis]', { timeout: 20000 }); await page.waitForTimeout(500);
  ok('the reopened take shows its per-note result', (await page.locator('[data-testid=notes-on-pitch]').count()) === 1);
  ok('its recording plays (audio fetched from the folder)', !(await page.locator('[data-testid=replay-mine]').isDisabled()));
  await page.click('[data-testid=your-takes]'); await page.waitForSelector('[data-testid=take-list] li'); await page.click('.take-list .text-btn.danger'); await page.waitForTimeout(1500);
  f = files();
  ok('deleting the take deletes its files', !f.some(x => x.startsWith('My takes/') || x.startsWith('data/sessions/')));
  ok('the recitation stays', f.some(x => x.startsWith('Recitations/')));
  ok('no errors in the page', errors.length === 0, errors.join(' | '));
} finally {
  await browser.close(); srv.kill(); fs.rmSync(LIB, { recursive: true, force: true });
}
console.log(`${results.filter(Boolean).length}/${results.length} passed`); process.exit(results.every(Boolean) ? 0 : 1);
