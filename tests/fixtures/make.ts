import fs from 'node:fs';
import { melody, Seg, addNoise } from '../unit/synth';
const PHRASE: Seg[] = [
  [0.6, 180, 180], [0.15, 180, 200], [0.8, 200, 200], [0.2, 200, 170], [1.0, 170, 170, 30], [0.5, 0, 0],
  [0.5, 170, 190], [0.9, 190, 190], [0.25, 190, 225], [0.7, 225, 225], [0.3, 225, 180], [0.8, 180, 180], [0.5, 0, 0],
  [0.4, 160, 160], [0.2, 160, 200], [1.1, 200, 200, 25], [0.3, 200, 150], [0.9, 150, 150], [0.6, 0, 0]];
function wav(x: Float32Array, sr: number, file: string) {
  const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(sr, 24); b.writeUInt32LE(sr * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40);
  for (let i = 0; i < x.length; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i])) * 32767), 44 + i * 2); fs.writeFileSync(file, b);
}
const ref = melody([[0.8, 0, 0], ...PHRASE, ...PHRASE], 0, 1, 44100);
wav(addNoise(ref, 40), 44100, 'tests/fixtures/reference.wav'); // run from the repo root: npm run fixtures
// "user": +3 semitones, 12 % slower, one held note sung sharp, plus room noise; leading silence for mic startup
const wrong = PHRASE.map(s => s.slice() as Seg); wrong[9] = [0.7, 250, 250];
const user = melody([[1.5, 0, 0], ...PHRASE, ...wrong, [4, 0, 0]], 3, 1.12, 48000);
wav(addNoise(user, 32), 48000, 'tests/fixtures/user-mic.wav');
console.log('fixtures written', ref.length / 44100, user.length / 48000);
