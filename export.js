// PORE export: PNG, SVG, looping GIF and a contact sheet of the bestiary.
// Everything renders offscreen at a fixed "printed" resolution, so exports
// do not depend on the window size. Every frame is two colours, so each
// panel becomes a mask: 1 = ink, 0 = paper.

import { makeView, LOOP } from './pore.js';
import { KINDS } from './kinds.js';
import { GifWriter } from './gif.js';
import { cropMask, paintDots } from './plate.js';
import { applyGrain } from './grain.js';

const PANELS = { dither: 0, ink: 1, contour: 2 };
export const TARGETS = ['triptych', 'dither', 'ink', 'contour', 'checker'];
const tick = () => new Promise((r) => setTimeout(r, 0));

// three offscreen views for one kind; reused across frames
export class Rig {
  constructor(glsl) {
    this.views = [0, 1, 2].map((m) => {
      const v = makeView(document.createElement('canvas'), m);
      v.setKind(glsl);
      return v;
    });
    this.c2 = document.createElement('canvas');
  }
  // render one panel at w×h and return its ink mask
  mask(mode, s, w, h) {
    const v = this.views[mode];
    v.setSize(w, h);
    v.draw(s);
    this.c2.width = w; this.c2.height = h;
    const g = this.c2.getContext('2d', { willReadFrequently: true });
    g.drawImage(v.canvas, 0, 0);
    const d = g.getImageData(0, 0, w, h).data;
    const P = s.paper.map((c) => c * 255), I = s.ink.map((c) => c * 255);
    const m = new Uint8Array(w * h);
    for (let i = 0, o = 0; i < m.length; i++, o += 4) {
      const dp = (d[o] - P[0]) ** 2 + (d[o + 1] - P[1]) ** 2 + (d[o + 2] - P[2]) ** 2;
      const di = (d[o] - I[0]) ** 2 + (d[o + 1] - I[1]) ** 2 + (d[o + 2] - I[2]) ** 2;
      m[i] = di < dp ? 1 : 0;
    }
    return { m, w, h };
  }
  dispose() { this.views.forEach((v) => v.dispose()); }
}

const kindOf = (id) => KINDS.find((k) => k.id === id) ?? KINDS[0];
const modesFor = (target) => (target === 'triptych' ? [0, 1, 2] : target === 'checker' ? [0, 1] : [PANELS[target]]);

// nearest-neighbour upscale of a mask by an integer factor
export function upscale({ m, w, h }, k) {
  if (k === 1) return { m, w, h };
  const W = w * k, H = h * k, out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const src = ((y / k) | 0) * w, dst = y * W;
    for (let x = 0; x < W; x++) out[dst + x] = m[src + ((x / k) | 0)];
  }
  return { m: out, w: W, h: H };
}

// side-by-side masks -> one mask
export function hcat(list) {
  const h = list[0].h, w = list.reduce((a, b) => a + b.w, 0), m = new Uint8Array(w * h);
  let ox = 0;
  for (const p of list) {
    for (let y = 0; y < h; y++) m.set(p.m.subarray(y * p.w, (y + 1) * p.w), y * w + ox);
    ox += p.w;
  }
  return { m, w, h };
}

export function maskToCanvas({ m, w, h }, s) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h);
  const P = s.paper.map((x) => Math.round(x * 255)), I = s.ink.map((x) => Math.round(x * 255));
  for (let i = 0, o = 0; i < m.length; i++, o += 4) {
    const col = m[i] ? I : P;
    img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

export const hexOf = (rgb) => '#' + rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');
const canvasBlob = (c) => new Promise((r) => c.toBlob(r, 'image/png'));

// ---------- PNG ----------
// dither and contour keep their printed pixels (upscaled ×scale);
// the ink panel is rendered straight at the output size, so its edge is clean
export async function png(s, { target, res, scale }) {
  const rig = new Rig(kindOf(s.kind).glsl);
  try {
    const parts = modesFor(target === 'checker' ? 'triptych' : target).map((mode) =>
      mode === 1 ? rig.mask(1, s, res * scale, res * scale) : upscale(rig.mask(mode, s, res, res), scale));
    return canvasBlob(maskToCanvas(hcat(parts), s));
  } finally { rig.dispose(); }
}

// ---------- SVG ----------
// printed panels: one rect per horizontal run of ink pixels
function runsSVG({ m, w, h }, ox, k) {
  let d = '';
  for (let y = 0; y < h; y++) {
    let x = 0;
    while (x < w) {
      if (!m[y * w + x]) { x++; continue; }
      const x0 = x;
      while (x < w && m[y * w + x]) x++;
      d += `M${(ox + x0) * k} ${y * k}h${(x - x0) * k}v${k}h${-(x - x0) * k}z`;
    }
  }
  return d;
}

// ink panel: marching squares on the hi-res mask, segments linked into
// closed loops, Ramer–Douglas–Peucker simplification; filled even-odd
function traceSVG({ m, w, h }, ox, k) {
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : m[y * w + x]);
  const segs = [];
  // cell corners are pixel centres; edge points are midpoints between them
  for (let y = -1; y < h; y++) for (let x = -1; x < w; x++) {
    const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
    const code = a | (b << 1) | (c << 2) | (d << 3);
    if (code === 0 || code === 15) continue;
    const T = [x + 1, y + 0.5], R = [x + 1.5, y + 1], B = [x + 1, y + 1.5], L = [x + 0.5, y + 1];
    // pairs oriented so the ink stays on one side (needed to link loops)
    const table = {
      1: [[L, T]], 2: [[T, R]], 3: [[L, R]], 4: [[R, B]], 5: [[L, T], [R, B]], 6: [[T, B]], 7: [[L, B]],
      8: [[B, L]], 9: [[B, T]], 10: [[T, R], [B, L]], 11: [[B, R]], 12: [[R, L]], 13: [[R, T]], 14: [[T, L]],
    };
    for (const [p, q] of table[code]) segs.push([p, q]);
  }
  const key = (p) => p[0] * 4 + ',' + p[1] * 4;
  const from = new Map();
  for (const s of segs) from.set(key(s[0]), s);
  const used = new Set();
  let d = '';
  for (const s0 of segs) {
    if (used.has(s0)) continue;
    const loop = [];
    let s = s0;
    while (s && !used.has(s)) { used.add(s); loop.push(s[0]); s = from.get(key(s[1])); }
    if (loop.length < 3) continue;
    const pts = rdp(loop.concat([loop[0]]), 0.45);
    d += 'M' + pts.slice(0, -1).map((p) => `${((ox + p[0]) * k).toFixed(2)} ${(p[1] * k).toFixed(2)}`).join('L') + 'z';
  }
  return d;
}

function rdp(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0], [bx, by] = pts[pts.length - 1];
  const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
  let worst = 0, wi = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const e = Math.abs(dy * pts[i][0] - dx * pts[i][1] + bx * ay - by * ax) / L;
    const e2 = L === 1 && dx === 0 && dy === 0 ? Math.hypot(pts[i][0] - ax, pts[i][1] - ay) : e;
    if (e2 > worst) { worst = e2; wi = i; }
  }
  if (worst <= eps) return [pts[0], pts[pts.length - 1]];
  const a = rdp(pts.slice(0, wi + 1), eps), b = rdp(pts.slice(wi), eps);
  return a.slice(0, -1).concat(b);
}

export async function svg(s, { target, res }) {
  const rig = new Rig(kindOf(s.kind).glsl);
  try {
    const modes = modesFor(target === 'checker' ? 'triptych' : target);
    const fine = 4;                                   // ink panel traced at 4× the printed res
    let paths = '';
    modes.forEach((mode, i) => {
      if (mode === 1) paths += traceSVG(rig.mask(1, s, res * fine, res * fine), i * res * fine, 1 / fine);
      else paths += runsSVG(rig.mask(mode, s, res, res), i * res, 1);
    });
    const W = res * modes.length, H = res;
    const out = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W * 4}" height="${H * 4}" shape-rendering="crispEdges">
<title>PORE ${s.kind} seed ${s.seed}</title>
<rect width="${W}" height="${H}" fill="${hexOf(s.paper)}"/>
<path fill="${hexOf(s.ink)}" fill-rule="evenodd" d="${paths}"/>
</svg>`;
    return new Blob([out], { type: 'image/svg+xml' });
  } finally { rig.dispose(); }
}

// ---------- GIF: one full turn ----------
export async function gif(s, { target, res, frames = 72, delay = 8 }, progress = () => {}) {
  const rig = new Rig(kindOf(s.kind).glsl);
  try {
    const modes = modesFor(target === 'checker' ? 'triptych' : target);
    const w = res * modes.length, h = res;
    const colours = [s.paper, s.ink].map((c) => c.map((x) => Math.round(x * 255)));
    const writer = new GifWriter(w, h, colours, delay);
    for (let f = 0; f < frames; f++) {
      const t = { ...s, time: (f / frames) * LOOP };
      writer.frame(hcat(modes.map((mode) => rig.mask(mode, t, res, res))).m);
      if (f % 4 === 0) { progress(f, frames); await tick(); }
    }
    return new Blob([writer.end()], { type: 'image/gif' });
  } finally { rig.dispose(); }
}

// ---------- contact sheet ----------
// 3×3 bestiary. 'checker' alternates dither and ink cells like a print plate.
export async function sheet(s, { target, res, scale }, progress = () => {}) {
  const cols = 3, rows = Math.ceil(KINDS.length / cols);
  const cell = res * scale, cap = Math.max(22, Math.round(cell * 0.09)), pad = Math.round(cell * 0.08);
  const W = cols * cell, H = pad * 2 + rows * (cell + cap);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  const paper = hexOf(s.paper), ink = hexOf(s.ink);
  g.fillStyle = paper; g.fillRect(0, 0, W, H);
  const font = (px) => `${px}px ui-monospace, "SF Mono", Menlo, monospace`;
  g.fillStyle = ink; g.font = font(Math.round(cap * 0.5)); g.textBaseline = 'middle';
  const mode0 = target === 'triptych' ? 'checker' : target;
  g.fillText(`PORE — BESTIARY · ${mode0} · seed ${s.seed}`, Math.round(cap * 0.4), pad);
  for (let i = 0; i < KINDS.length; i++) {
    const k = KINDS[i], cx = (i % cols) * cell, cy = pad * 2 + ((i / cols) | 0) * (cell + cap);
    const mode = mode0 === 'checker' ? ((i % cols) + ((i / cols) | 0)) % 2 : PANELS[mode0];
    const rig = new Rig(k.glsl);
    try {
      const sk = { ...s, kind: k.id };
      const m = mode === 1 ? rig.mask(1, sk, cell, cell) : upscale(rig.mask(mode, sk, res, res), scale);
      g.drawImage(maskToCanvas(m, s), cx, cy);
    } finally { rig.dispose(); }
    g.fillStyle = ink; g.font = font(Math.round(cap * 0.5));
    g.fillText(`${String(i + 1).padStart(3, '0')}  ${k.name.toUpperCase()}`, cx + Math.round(cap * 0.4), cy + cell + cap / 2);
    progress(i, KINDS.length);
    await tick();
  }
  return canvasBlob(c);
}

// ---------- detail sheet ----------
// six zoom plates of the current specimen, like a swatch book: crops are
// picked where the dither is mid-tone, spread apart, zoom rising ×3 → ×14
export async function details(s, { res, grain = true }, progress = () => {}) {
  const rig = new Rig(kindOf(s.kind).glsl);
  try {
    // pick each crop with its own window size: as much of it inside the
    // form as possible (silhouette mask), then mid-tone dither, spread apart
    const full = rig.mask(0, s, res, res);
    const form = rig.mask(1, { ...s, inkStyle: 'negative' }, res, res);   // 1 = inside the form
    const sat = (m) => {                            // summed-area table
      const t = new Float64Array((res + 1) * (res + 1));
      for (let y = 0; y < res; y++) for (let x = 0; x < res; x++)
        t[(y + 1) * (res + 1) + x + 1] = m[y * res + x] + t[y * (res + 1) + x + 1] + t[(y + 1) * (res + 1) + x] - t[y * (res + 1) + x];
      return (x0, y0, x1, y1) => t[y1 * (res + 1) + x1] - t[y0 * (res + 1) + x1] - t[y1 * (res + 1) + x0] + t[y0 * (res + 1) + x0];
    };
    const inForm = sat(form.m), inkSum = sat(full.m);
    const sizes = [3, 4, 6, 8, 10, 14].map((z) => Math.ceil(360 / Math.max(2, Math.round(z * 1.5))));
    const picks = [];
    for (const n of sizes) {
      const h = n >> 1;
      let best = { x: res / 2, y: res / 2 }, bs = -1e9;
      for (let y = h; y <= res - h; y += 2) for (let x = h; x <= res - h; x += 2) {
        const area = (2 * h) * (2 * h);
        const f = inForm(x - h, y - h, x + h, y + h) / area;
        const t = inkSum(x - h, y - h, x + h, y + h) / area;
        const spread = picks.length ? Math.min(...picks.map((p) => Math.hypot(p.x - x, p.y - y))) / res : 0.5;
        const score = 3 * f - Math.abs(t - 0.5) + 0.6 * Math.min(spread, 0.35);
        if (score > bs) { bs = score; best = { x, y }; }
      }
      picks.push(best);
    }
    const zooms = [3, 4, 6, 8, 10, 14];
    const cols = 3, rows = 2, sq = 360, gap = 70, padX = 90, padY = 90, cap = 34;
    const W = padX * 2 + cols * sq + (cols - 1) * gap, H = padY * 2 + rows * (sq + cap) + (rows - 1) * (gap - cap);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const paper = hexOf(s.paper), ink = hexOf(s.ink);
    g.fillStyle = paper; g.fillRect(0, 0, W, H);
    const tile = document.createElement('canvas'), c2 = document.createElement('canvas');
    tile.width = tile.height = sq;
    const view = rig.views[0];
    for (let i = 0; i < 6; i++) {
      const p = picks[i], z = zooms[i];
      const cellPx = Math.max(2, Math.round(z * 1.5));
      const n = Math.ceil(sq / cellPx);
      // printed px (x, y-down) -> view-space uv (y up)
      const centre = [(2 * p.x / res) - 1, 1 - (2 * p.y / res)];
      const m = cropMask(view, s, centre, res, n, n, c2);
      paintDots(tile.getContext('2d'), m, n, n, cellPx, 'gap', paper, ink);
      const x = padX + (i % cols) * (sq + gap), y = padY + ((i / cols) | 0) * (sq + gap);
      g.drawImage(tile, 0, 0, sq, sq, x, y, sq, sq);
      g.fillStyle = ink;
      g.font = '600 17px ui-monospace, "SF Mono", Menlo, monospace';
      g.textAlign = 'right'; g.textBaseline = 'top';
      g.fillText(`PLATE - ${String(i + 1).padStart(3, '0')}  ×${z}`, x + sq, y + sq + 10);
      progress(i, 6);
      await tick();
    }
    g.textAlign = 'left';
    g.font = '15px ui-monospace, "SF Mono", Menlo, monospace';
    g.fillText(`PORE · ${kindOf(s.kind).name.toUpperCase()} · ${s.dither} · seed ${s.seed}`, padX, padY / 2);
    if (grain) applyGrain(g, W, H, 1.2, s.seed);
    return canvasBlob(c);
  } finally { rig.dispose(); }
}

export function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
