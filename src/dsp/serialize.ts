// JSON (de)serialisation for analyses / profiles. Typed arrays become plain
// arrays tagged with their type; NaN becomes null.
export function toJSONSafe(value: unknown, opts: { dropSpectrogram?: boolean } = {}): unknown {
  const walk = (v: any, key?: string): any => {
    if (opts.dropSpectrogram && key === 'spectrogram') return null;
    if (v instanceof Float32Array || v instanceof Uint8Array || v instanceof Int32Array) {
      const t = v instanceof Float32Array ? 'f32' : v instanceof Uint8Array ? 'u8' : 'i32';
      const arr = Array.from(v as ArrayLike<number>, x => (Number.isFinite(x) ? (t === 'f32' ? Math.round(x * 1000) / 1000 : x) : null));
      return { __t: t, d: arr };
    }
    if (typeof v === 'number') return Number.isFinite(v) ? v : '__NaN';
    if (Array.isArray(v)) return v.map(x => walk(x));
    if (v && typeof v === 'object') { const o: any = {}; for (const k of Object.keys(v)) o[k] = walk(v[k], k); return o; }
    return v;
  };
  return walk(value);
}

export function fromJSONSafe<T>(value: unknown): T {
  const walk = (v: any): any => {
    if (v && typeof v === 'object' && !Array.isArray(v) && typeof v.__t === 'string' && Array.isArray(v.d)) {
      const d = v.d.map((x: number | null) => (x === null ? NaN : x));
      return v.__t === 'f32' ? Float32Array.from(d) : v.__t === 'u8' ? Uint8Array.from(d) : Int32Array.from(d);
    }
    if (v === '__NaN') return NaN; // numbers that were non-finite
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') { const o: any = {}; for (const k of Object.keys(v)) o[k] = walk(v[k]); return o; }
    return v;
  };
  return walk(value) as T;
}
