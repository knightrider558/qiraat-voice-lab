// Build: bundle workers → inline as strings → bundle app → single self-contained index.html
import { build } from 'esbuild';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), '..')); // paths below are relative to the repo root
const out = 'dist'; fs.mkdirSync(out, { recursive: true });
const common = { bundle: true, minify: true, target: ['es2020', 'safari15', 'chrome90'], write: false, logLevel: 'warning', nodePaths: [path.resolve('node_modules')] };
const w = async f => (await build({ ...common, entryPoints: [f], format: 'iife' })).outputFiles[0].text;
const [ana, live] = await Promise.all([w('src/workers/analysis.worker.ts'), w('src/workers/live.worker.ts')]);
const virtual = { name: 'virtual', setup(b) {
  b.onResolve({ filter: /^virtual:workers$/ }, a => ({ path: a.path.slice(8), namespace: 'v' }));
  b.onLoad({ filter: /.*/, namespace: 'v' }, a => ({ loader: 'js', contents: `export const ANALYSIS_WORKER_SRC = ${JSON.stringify(ana)}; export const LIVE_WORKER_SRC = ${JSON.stringify(live)};` }));
} };
const app = await build({ ...common, entryPoints: ['src/main.tsx'], format: 'iife', jsx: 'automatic', plugins: [virtual], define: { 'process.env.NODE_ENV': '"production"' } });
const js = app.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
// the default theme's colours as CSS variables, so the page is right before any script runs (src/ui/theme.ts is the source)
const themeMod = (await build({ ...common, minify: false, entryPoints: ['src/ui/theme.ts'], format: 'esm', platform: 'neutral' })).outputFiles[0].text;
const theme = await import('data:text/javascript;base64,' + Buffer.from(themeMod).toString('base64'));
const def = theme.THEMES[theme.DEFAULT_THEME].t;
const rootVars = `:root{${Object.entries(theme.cssVars(def)).map(([k, v]) => `${k}:${v}`).join(';')}}\n`;
const css = rootVars + fs.readFileSync('src/styles.css', 'utf8');
const icon = 'data:image/svg+xml,' + encodeURIComponent(fs.readFileSync('public/icon.svg', 'utf8'));
const version = Date.now().toString(36);
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Qiraat Voice Lab</title><meta name="description" content="Offline-first voice analysis and recitation training studio. All processing happens on your device.">
<meta name="theme-color" content="${def.bg}"><link rel="icon" href="${icon}"><link rel="manifest" href="manifest.webmanifest">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; media-src 'self' blob: data:; img-src 'self' blob: data:; connect-src 'self' blob: data: https: http:">
<style>${css}</style></head><body><div id="root"></div><noscript>Qiraat Voice Lab needs JavaScript.</noscript><script>${js}</script></body></html>`;
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, 'sw.js'), fs.readFileSync('public/sw.js.tpl', 'utf8').replace('__VERSION__', version));
for (const f of ['manifest.webmanifest', 'icon.svg']) fs.copyFileSync(path.join('public', f), path.join(out, f));
console.log(`dist/index.html ${(html.length / 1024).toFixed(0)} KB · build ${version}`);
