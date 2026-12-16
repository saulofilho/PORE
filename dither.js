// PORE dither set. GPU kinds are thresholds computed in the shader;
// CPU kinds (error diffusion) read the shaded tone back and diffuse in JS,
// because error diffusion needs each pixel's neighbours already decided.

export const DITHERS = [
  { id: 'stipple',  name: 'stipple',          gpu: 0, note: 'bayer 8 mixed with hash noise' },
  { id: 'bayer2',   name: 'bayer 2×2',        gpu: 1 },
  { id: 'bayer4',   name: 'bayer 4×4',        gpu: 2 },
  { id: 'bayer8',   name: 'bayer 8×8',        gpu: 3 },
  { id: 'blue',     name: 'blue noise',       gpu: 4, note: '64×64 void-and-cluster mask' },
  { id: 'hatch',    name: 'hatch',            gpu: 5, note: 'diagonal lines, crossed in the dark' },
  { id: 'halftone', name: 'square halftone',  gpu: 6, note: 'square dot per cell, area = darkness' },
  { id: 'atkinson', name: 'atkinson',         cpu: 'atkinson', note: '6 neighbours, 3/4 of the error' },
  { id: 'floyd',    name: 'floyd–steinberg',  cpu: 'floyd', note: 'serpentine scan' },
];

// ---------- blue noise: void-and-cluster (Ulichney 1993) ----------

let BLUE = null;

export function blueNoise(N = 64, sigma = 1.5) {
  if (BLUE) return BLUE;
  const n = N * N;
  // toroidal gaussian kernel, indexed by wrapped offset
  const K = new Float32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const dx = Math.min(x, N - x), dy = Math.min(y, N - y);
    K[y * N + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
  }
  const E = new Float32Array(n);
  const on = new Uint8Array(n);
  const splat = (i, s) => {
    const px = i % N, py = (i / N) | 0;
    for (let y = 0; y < N; y++) {
      const ky = ((y - py + N) % N) * N, row = y * N;
      for (let x = 0; x < N; x++) E[row + x] += s * K[ky + ((x - px + N) % N)];
    }
  };
  const tightest = () => { let b = -1, v = -1; for (let i = 0; i < n; i++) if (on[i] && E[i] > v) { v = E[i]; b = i; } return b; };
  const loosest  = () => { let b = -1, v = 1e9; for (let i = 0; i < n; i++) if (!on[i] && E[i] < v) { v = E[i]; b = i; } return b; };

  // seeded random start, ~10% on
  let s = 12345;
  const rnd = () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const ones0 = Math.round(n * 0.1);
  for (let c = 0; c < ones0; ) { const i = (rnd() * n) | 0; if (!on[i]) { on[i] = 1; splat(i, 1); c++; } }
  // relax: move the tightest cluster point into the largest void until stable
  for (let guard = 0; guard < n; guard++) {
    const t = tightest(); on[t] = 0; splat(t, -1);
    const v = loosest();
    if (v === t) { on[t] = 1; splat(t, 1); break; }
    on[v] = 1; splat(v, 1);
  }
  const start = on.slice(), startE = E.slice();
  const rank = new Int32Array(n);
  // phase 1: peel the initial points off, highest energy first
  for (let r = ones0 - 1; r >= 0; r--) { const t = tightest(); on[t] = 0; splat(t, -1); rank[t] = r; }
  // phase 2+3: refill voids from the initial pattern up to all pixels
  on.set(start); E.set(startE);
  for (let r = ones0; r < n; r++) { const v = loosest(); on[v] = 1; splat(v, 1); rank[v] = r; }

  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.floor((rank[i] + 0.5) / n * 256);
  BLUE = { N, data: out };
  return BLUE;
}

// ---------- error diffusion ----------
// tone: Float32Array of 0..1 (1 = paper), w×h, row 0 at the top.
// returns Uint8Array mask, 1 = ink.

export function diffuse(tone, w, h, kind) {
  const e = tone; // diffused in place; caller passes a scratch copy
  const ink = new Uint8Array(w * h);
  if (kind === 'atkinson') {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, old = e[i];
      if (old >= 0.999) continue;                   // untouched paper stays clean
      const nw = old < 0.5 ? 0 : 1;
      ink[i] = nw ? 0 : 1;
      const q = (old - nw) / 8;
      if (x + 1 < w) e[i + 1] += q;
      if (x + 2 < w) e[i + 2] += q;
      if (y + 1 < h) {
        if (x > 0) e[i + w - 1] += q;
        e[i + w] += q;
        if (x + 1 < w) e[i + w + 1] += q;
      }
      if (y + 2 < h) e[i + 2 * w] += q;
    }
  } else {
    for (let y = 0; y < h; y++) {
      const ltr = (y & 1) === 0, dir = ltr ? 1 : -1;
      for (let k = 0; k < w; k++) {
        const x = ltr ? k : w - 1 - k;
        const i = y * w + x, old = e[i];
        if (old >= 0.999) continue;
        const nw = old < 0.5 ? 0 : 1;
        ink[i] = nw ? 0 : 1;
        const q = old - nw;
        const xn = x + dir, xp = x - dir;
        if (xn >= 0 && xn < w) e[i + dir] += q * 7 / 16;
        if (y + 1 < h) {
          if (xp >= 0 && xp < w) e[i + w - dir] += q * 3 / 16;
          e[i + w] += q * 5 / 16;
          if (xn >= 0 && xn < w) e[i + w + dir] += q * 1 / 16;
        }
      }
    }
  }
  return ink;
}
