import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { applyTheme, loadThemeChoice } from './ui/theme';

// the learner's colour theme (Settings → Colours), before the first paint
applyTheme(loadThemeChoice(), false);

createRoot(document.getElementById('root')!).render(<App />);

// Offline support: when served over http(s), cache the app shell with a service worker.
// When opened as a local file the whole app is already inside this one HTML file.
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
  addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(err => console.warn('Service worker registration failed', err)); });
}
