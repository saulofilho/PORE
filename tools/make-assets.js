// Builds the README images, share image and icons from the page itself.
// Run in the browser console on the PORE page:
//   const m = await import('./tools/make-assets.js');
//   await m.makeAll((name, blob) => /* save blob as assets/<name> */);
// Every asset uses fixed seeds and times, so a rebuild gives the same files.

import * as X from '../export.js';
import { KINDS } from '../kinds.js';
import { DITHERS } from '../dither.js';
import { INKS, PALETTES, hex } from '../pore.js';
import { cropMask, paintDots } from '../plate.js';
import { applyGrain } from '../grain.js';

const base = (over = {}) => {
  const pal = PALETTES[over.palette ?? 'mono'];
  return {
    kind: 'knot', seed: 1, time: 3.2, light: 2.3, bands: 6, tone: 1, cell: 4,
    dither: 'stipple', inkStyle: 'silhouette', pixel: 3,
    paper: hex(pal.paper), ink: hex(pal.ink), ...over,
  };
};
const MONO = '600 {}px ui-monospace, "SF Mono", Menlo, monospace';
const font = (px, w = '600') => MONO.replace('600', w).replace('{}', px);
const blob = (c, type = 'image/png', q) => new Promise((r) => c.toBlob(r, type, q));
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const kindGlsl = (id) => KINDS.find((k) => k.id === id).glsl;

// a grid of labelled cells; cell(i) returns a mask {m,w,h} at final size
async function grid(s, items, cols, size, cell, gap = 0) {
  const cap = 34, pad = 28, rows = Math.ceil(items.length / cols);
  const c = canvas(pad * 2 + cols * size + (cols - 1) * gap, pad * 2 + rows * (size + cap));
  const g = c.getContext('2d');
  g.fillStyle = X.hexOf(s.paper); g.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < items.length; i++) {
    const x = pad + (i % cols) * (size + gap), y = pad + ((i / cols) | 0) * (size + cap);
    g.drawImage(X.maskToCanvas(await cell(i), s), x, y);
    g.fillStyle = X.hexOf(s.ink); g.font = font(15); g.textBaseline = 'middle';
    g.fillText(items[i], x + 8, y + size + cap / 2);
  }
  return c;
}

export async function makeAll(save, log = console.log) {
  const out = async (name, b) => { await save(name, b); log(name, b.size); };

  // 1. hero: the triptych turning once
  await out('hero.gif', await X.gif(base(), { target: 'triptych', res: 192, frames: 72, delay: 8 }));

  // 2. the violet contour plate, after the line reference
  await out('contour-violet.gif', await X.gif(base({ kind: 'coil', palette: 'violet', seed: 4 }), { target: 'contour', res: 240, frames: 72, delay: 8 }));

  // 3. bestiary contact sheet, dither and ink alternating
  await out('bestiary.png', await X.sheet(base(), { target: 'checker', res: 192, scale: 2 }));

  // 4. the nine dithers on one specimen
  {
    const s = base(), rig = new X.Rig(kindGlsl('knot'));
    const c = await grid(s, DITHERS.map((d) => d.name), 3, 256, (i) =>
      X.upscale(rig.mask(0, { ...s, dither: DITHERS[i].id }, 128, 128), 2));
    rig.dispose();
    await out('dithers.png', await blob(c));
  }

  // 5. the five ink styles
  {
    const s = base({ kind: 'membrane', seed: 7 }), rig = new X.Rig(kindGlsl('membrane'));
    const c = await grid(s, INKS.map((k) => k.name), 5, 256, (i) =>
      rig.mask(1, { ...s, inkStyle: INKS[i].id }, 256, 256), 18);
    rig.dispose();
    await out('inks.png', await blob(c));
  }

  // 6. one zoom plate ×8 with gap dots and grain, framed
  {
    const s = base(), rig = new X.Rig(kindGlsl('knot'));
    const W = 900, H = 600, cellPx = 30, cols = W / cellPx, rows = H / cellPx, f = 18;   // whole cells only
    const m = cropMask(rig.views[0], s, [-0.32, 0.12], 256, cols, rows, canvas(1, 1));
    const c = canvas(W + 2 * f, H + 2 * f), g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    const inner = canvas(W, H), gi = inner.getContext('2d');
    paintDots(gi, m, cols, rows, cellPx, 'gap', X.hexOf(s.paper), X.hexOf(s.ink));
    applyGrain(gi, W, H, 1);
    g.drawImage(inner, f, f);
    rig.dispose();
    await out('plate.jpg', await blob(c, 'image/jpeg', 0.9));
  }

  // 7. detail sheet; JPEG because the grain will not compress as PNG
  {
    const png = await X.details(base(), { res: 256, grain: true });
    const bmp = await createImageBitmap(png);
    const c = canvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    await out('details.jpg', await blob(c, 'image/jpeg', 0.88));
  }

  // 8. share image 1200×630: title band over the three panels
  {
    const s = base(), rig = new X.Rig(kindGlsl('knot'));
    const c = canvas(1200, 630), g = c.getContext('2d');
    g.fillStyle = X.hexOf(s.ink); g.fillRect(0, 0, 1200, 630);
    const parts = [X.upscale(rig.mask(0, s, 200, 200), 2), rig.mask(1, s, 400, 400), X.upscale(rig.mask(2, s, 200, 200), 2)];
    parts.forEach((p, i) => g.drawImage(X.maskToCanvas(p, s), i * 400, 230));
    rig.dispose();
    g.fillStyle = X.hexOf(s.paper); g.textBaseline = 'alphabetic';
    g.font = font(104, '700'); g.fillText('PORE', 48, 132);
    g.font = font(26, '400');
    g.fillText('dithered sculptures · 9 porous specimens printed in 1-bit', 52, 186);
    await out('og.png', await blob(c));
  }

  // 9. icons: the pierced knot as an ink silhouette
  for (const [name, n] of [['icon-32.png', 32], ['icon-180.png', 180], ['icon-512.png', 512]]) {
    const s = base({ time: 0 }), rig = new X.Rig(kindGlsl('knot'));
    const m = rig.mask(1, s, n, n);
    rig.dispose();
    await out(name, await blob(X.maskToCanvas(m, s)));
  }
}
