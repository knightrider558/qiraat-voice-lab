# Qiraat Voice Lab

**See the voice. Understand the voice. Train your own voice.**

An offline-first voice analysis and recitation training studio that runs entirely in your browser. There is no account, no cloud and no upload: all audio stays on your device. Run it with `npm start` and everything is also kept as ordinary files in a folder on your computer (see *Your library folder*).

## The experience (v2)

One screen: import a recitation ("Choose a voice to learn from"), and the reciter's voice becomes an olive line on a pitch-over-time chart (Hz scale on the left). Silence leaves gaps; uncertain pitch is drawn faint and dashed. The chart also shows:

- **Notes**: every note the reciter holds (from about 0.12 s; slides between notes are not notes) is a box at its pitch with its name (D3, E3…, with cents when it sits between two piano notes, as in many maqams). Held notes (≥ 0.45 s) also get a bracket with their length and whether the voice stayed steady or used vibrato. After a take, and live while you record, each note shows ✓ when you sang it within half a semitone, or how far off you were (+0.8 = 0.8 semitones too high); hovering says which way to correct.
- **High, middle and low voice**: warm and cool bands mark the reciter's high and low voice (outside the home pitch ± 3.5 semitones); note boxes and the time-at-pitch outline take the band's colour.
- **Show ▾** (above the chart): turn each layer on or off: hover details, the current-note highlight and tag, note boxes, note names and results, held-note brackets, the high / low voice bands, the higher / lower shading, insight markers, the loudness lane and the time-at-pitch outline (hiding the last two gives their space to the chart). *Just the voices* leaves only the two lines, the time axis and the phrases. The choice is remembered.
- **The note sounding now** lights up as the recitation plays or you record: it fills like a karaoke bar, a dark tag names it (note, Hz, high / middle / low voice), and the chart shows about 12 seconds that glide with the voice so the current moment stays a third of the way in. While you recite, your tag shows ✓ on the note or how far above or below it you are.
- **Note-scale spectrogram** (Explore details → This voice): rows spaced by pitch, like the pitch chart's note axis, with a dotted line at every C, so harmonics read as notes. *Note scale* switches it back to plain Hz. Low notes look soft because the frequency bins there are wider than a semitone.
- **The pitch scale follows the view**: zoom in and the scale fits the notes in sight (eased, so it never jumps), which gives each note room.
- **A strip above the chart** sums up the recitation: range, home pitch and note, the share of time in the low / middle / high voice, how many notes and held notes; after a take, how many notes were on pitch and how many phrases were close.
- **Phrases** along the bottom turn green (close) or terracotta (practise) after a take, with the pauses between them; hover one for its time, length, pitch range and how it went, tap it to practise it.
- **Resting pitches**: dashed lines at the pitches the reciter holds notes on, found from the recording's held notes (no fixed scale assumed, so maqam steps such as three-quarter tones stay where the reciter puts them). The most-used one is labelled *home*.
- **Time at pitch** (right edge): how long each voice spends at each pitch, the reciter filled and you outlined.
- **Loudness**: the band around the line and a lane under the chart (the reciter filled, you as a line).
- **Breaks**: the line breaks only where there is no pitch to measure: pauses, breaths, the brief stop of consonants such as ت ك ق, and unvoiced sounds such as س ح. Short breaks (≤ 0.16 s, steps of up to 5 semitones) are bridged by a faint dotted join so the melody reads as one line; no pitch values are added. Fast slides between notes, which used to drop out because the tracker's confidence dips while the pitch moves, are now kept (voicing hysteresis: ≤ 120 ms runs measured with a looser threshold that continue smoothly from both sides).
- **Hover anywhere** for the exact Hz and note of both voices, whether the reciter is in the high, middle or low voice, holding a note (how long, how steady, vibrato) or rising / falling, how it relates to the resting pitches, and how your note compared.
- **Hover readout**: time, Hz, note and cents for both voices, how far apart they are and both loudness values, with Hz and time tags on the axes. While playing, the reciter's current Hz is tagged on the axis; while recording, yours is shown next to your dot.
- **Zoom**: + / − / Fit, or ⌘/Ctrl + scroll (trackpad pinch); scroll sideways to pan. *How to read* in the chart's legend explains all of this.

Press record:

- **Practice run**: listen first, then recite on your own at your own pace. Your voice is placed on the reciter's chart by online alignment as you go, and the analysis comes at the end.
- **Live feedback**: the reference plays and your voice (terracotta) is drawn live over the reciter's chart on the same timeline. Use headphones; if you can't, echo reduction is switched on.

**Speed** (0.5×–1.5×, under the chart): slow the reciter down to follow the pitch and loudness on the chart; the pitch itself is unchanged. Live feedback plays the reciter at the chosen speed too.

When you stop, your take is aligned by DTW and you get **Your recitation analysis** plus markers on the path: an **overall match** (the share of your voiced audio in phrases that followed the reciter closely, the same rule as the headline) with a checklist for pitch alignment, transitions, held notes and phrasing; **key insights** with time links; and an **improvement tip** for the biggest issue with a *Practise this section* button. Tap a marker for what happened, reciter vs you, how to improve, and a practice exercise, with replay, both-in-turn and slow-loop buttons. Hz, notes, spectrograms and measurements sit behind **Explore details**.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. From a clone of this repository:

```
npm install
npm run build        # bundles the app into dist/index.html (one self-contained file)
npm start            # serves it on http://localhost:8080
```

**YouTube and other page links** also need [yt-dlp](https://github.com/yt-dlp/yt-dlp) on this computer (macOS: `brew install yt-dlp`); recording files work without it. Open http://localhost:8080, paste a YouTube link (or Instagram, TikTok, Facebook, X, SoundCloud or Vimeo) and press **Fetch**. `server/serve.mjs` serves the app and runs yt-dlp on this computer to download the audio track; nothing goes through a third-party service. It listens on localhost only and accepts requests only from the app's own pages. Direct links to media files are fetched by the browser itself, and fall back to the helper if the site blocks browser downloads. Load the page once and it keeps working offline (you can also "Install app" from the browser menu); link imports need the internet.

### Your library folder

With `npm start`, everything the app stores is also written to **`~/Documents/Qiraat Voice Lab`** (set `QVL_LIBRARY=/some/folder` to use another folder):

```
Qiraat Voice Lab/
  Recitations/   the recitations you imported, as audio files (the original MP3 / M4A / MP4 …)
  My takes/      your recorded takes, as WAV files named by date and time
  data/          analyses (profiles), practice sessions and audio index, as JSON
  README.txt
```

If the browser's storage is cleared, or the app is opened in another browser on this computer, it reloads everything from the folder when it starts. Deleting a voice or a take in the app deletes its files too, and *Start over → Delete everything* empties the library. **Your takes** (on the practice screen) lists every take for the current voice with its score; open one to see its analysis on the chart again and hear the recording. Opened from `dist/index.html` or another static server, the app keeps everything in the browser only, and says so in *Change voice*.

**Without the server:** after `npm run build`, open `dist/index.html` in Chrome, Edge or Safari, or copy the `dist/` folder anywhere (any static host works, e.g. `cd dist && python3 -m http.server 8080`). The whole app is in that one file and works with no internet, but page links such as YouTube can't be fetched (choose a recording file instead) and there is no library folder: everything stays in the browser.

## Develop

```
npm run build          # scripts/build.mjs: bundles src/ into dist/index.html + sw.js
npm run typecheck      # TypeScript over all of src/
npm test               # unit tests (DSP + insights) on synthetic audio with known ground truth
npm run e2e            # end-to-end acceptance test in real Chrome with a fake microphone (build first)
npm run e2e:library    # the library folder: save, restore after storage loss, reopen and delete a take
```

The end-to-end tests use Google Chrome (`CHROME=/path/to/chrome` to pick another browser) and generate their WAV fixtures with `npm run fixtures`; the MP3 / M4A / WebM / MP4 fixtures in `tests/fixtures/` are the same synthetic melody encoded with ffmpeg. No real recitation audio is included in the repository.

### Project layout

```
src/
  dsp/          pitch tracking (YIN + Viterbi), notes, phrases, DTW comparison, insights, coaching: no UI code
  audio/        decoding, WAV encoding, worker jobs, microphone capture
  workers/      analysis / comparison worker and live (microphone) worker
  store/        browser storage (IndexedDB) and the library-folder mirror
  ui/           React app: studio/ (main screen and chart), pages/ (Explore details), viz/ (charts)
  report/       self-contained HTML reports
public/         icon, web manifest and service-worker template copied into dist/
scripts/        build.mjs (esbuild → one self-contained dist/index.html)
server/         serve.mjs: local server (static files, YouTube fetch via yt-dlp, library folder API)
tests/
  unit/         node:test unit tests and the synthetic-audio generator
  e2e/          Playwright end-to-end tests (app.mjs, library.mjs)
  fixtures/     synthetic audio fixtures (make.ts generates the WAVs)
docs/           ARCHITECTURE.md: design, data model, pipeline and limitations
```

## Verified

- v2: 28 unit tests (DSP + insights engine: higher/lower, unstable sustained vowel, abrupt transition, faithful imitation produces only positive markers; no octave jumps when a harmonic or sub-harmonic briefly dominates, a case that fools plain YIN; a quick, light high flick drawn high rather than an octave low, while a real low note stays low; resting pitches found off the semitone grid, e.g. a three-quarter-tone step; fast glides kept while noise, octave jumps and long gaps stay gaps; short islands read at ½ or ⅓ of the surrounding pitch put back, a genuinely low passage left alone; notes found while slides between them are left out, and per-note offsets of a take) and 22 end-to-end checks covering the new flow, both practice modes, the Show menu, link import (and a clear explanation when YouTube links are used without the helper), video import, offline reopening and `file://`, plus 13 checks of the library folder (the recitation and take saved as audio files with their JSON, everything restored in a fresh browser profile, a take reopened and played from the folder, deletion removing its files).

v1 checks:

- 17 DSP unit tests on synthetic fixtures with known ground truth: YIN within 2–3 ¢ from 65 to 880 Hz; no octave error with a weak fundamental; glide tracking (median < 8 ¢); no pitch invented on noise or silence; 20 dB SNR robustness; phrase and pause segmentation; vibrato rate and extent; clipping; DTW warp recovery; transposed + time-stretched imitation (register offset +4 st found, relative MAE < 30 ¢); a wrong held note localised and labelled "higher"; online live alignment; JSON round-trip; a 158 s recording analysed in ~5 s.
- 23 end-to-end checks in real Chrome: service worker install; MP4-video, MP3, M4A/AAC and WebM/Opus import; analysis values; report export; live training via a fake microphone (live Hz, feedback); post-take comparison (+3 st register offset found, r = 0.98, deviation flagged); coaching; in-browser self-test; JSON export/import; offline reload with import and analysis while offline; `file://` mode; no external network requests; no page errors.

Not yet tested: real recitation recordings with different microphones and rooms, and Safari/iOS on a physical device.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the design, data model, pipeline and limitations.
