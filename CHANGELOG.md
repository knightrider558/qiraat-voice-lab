# Changelog

What changed in each version of Qiraat Voice Lab, newest first.

## v3 — Practice and feedback (December 2026)

- **Guided and Detailed views.** Guided (the default) shows the two voices, the current note and the comparison with a one-line guide. Detailed adds note boxes and names, held notes, high and low voice, loudness and time at pitch.
- **Two comparisons, never mixed.** *Melody shape* measures each voice from its own natural pitch, so a higher or lower voice is not a fault. *Actual pitch* compares the real pitch.
- **Alignment confidence.** Every phrase is checked before it is judged. Phrases that can't be lined up are marked *unsure*; a take of a different passage gets no feedback.
- **Phrase practice panel.** Reciter, slow, repeat, your attempts, *Reciter, then me*, record this phrase, mark as difficult, and leave a wrongly aligned phrase out.
- **Progress** that only claims what your takes support: a trend appears after three measured attempts at the same phrase.
- **Recording assistant.** A five-second microphone check, plus warnings for no sound, low level, clipping, noise or interruptions.
- **Import checks.** Clear messages for files that aren't audio or video, are empty, too large, too short, too long or silent.
- **Colour themes.** Settings → Colours offers *Natural* (the default), *Bright* and *Ocean*, plus your own colours for the reciter, you, the highlight and the buttons. Text shades are worked out so everything stays readable, and the reciter / you colours were checked for colour-blind readers.
- **Settings, redrawn.** One section at a time (*Look*, *Your voice*, *Practice feedback*, *Storage & backup*, *Check the app*, *About*) with a summary of each in the menu; voice-range presets, Strict ↔ Relaxed sliders with a live preview, ↺ on anything changed, and *Reset all settings*. *Check the app* reads 8 test notes on a tuner-style ruler.
- **Voice details, in plain words.** A voice picker, where the voice sits on a keyboard strip, and the notes it holds; exact numbers folded away.
- **Clear high notes** up to 880 Hz are now read at their true pitch.
- **Your voices, redesigned.** One card per reciter with its pitch picture, the name shown once, length and practice chips and *open now* on the current one; Rename / Export / Delete in a ⋯ menu, *Add the reciter's name* on unnamed voices, and a search once there are more than five.
- **Safer link helper.** The local helper refuses links to your local network.
- Cross-browser end-to-end test (Chrome and WebKit), and a Safari Private Browsing fix.

## v2 — The new experience (December 2026)

- One screen: import a recitation and see the reciter's voice as a line on a pitch chart.
- Note boxes with names, held-note brackets (steady or vibrato), high, middle and low voice, resting pitches and time at pitch.
- The note sounding now lights up as it plays; the chart glides with the voice.
- **Practice run** and **Live feedback** recording modes, and playback speed from 0.5× to 1.5×.
- After a take: overall match, key insights with time links, an improvement tip and markers on the chart.
- **Show ▾** menu to turn each chart layer on or off.
- YouTube and other links through the local helper (yt-dlp), and a library folder in `~/Documents/Qiraat Voice Lab`.
- Better pitch tracking: no octave jumps, fast slides kept, quick high ornaments drawn at the right height.

## v1 — Foundation

- Import audio and video, decode on the device, waveform.
- Voice analysis: pitch, notes, contour, spectrogram and voice characteristics.
- Reference library with profiles, categories, JSON export and import, and HTML reports.
- Recording studio with live pitch.
- Comparison engine (DTW) with relative and absolute modes, deviations and per-phrase scores.
- Improvement coach and practice history.
- Works offline as a single HTML file, with unit and end-to-end tests.
