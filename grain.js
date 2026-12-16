// Paper grain: a grey multiply layer (white = untouched) with mottling,
// fine tooth and a few fibres, plus sparse light specks where ink did not
// take. Procedural and seeded, so exports are repeatable.

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

// smooth value noise on a coarse grid, bilinear
function valueNoise(w, h, cell, r) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const g = new Float32Array(gw * gh).map(() => r());
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / cell, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / cell, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
      const a = g[iy * gw + ix], b = g[iy * gw + ix + 1], c = g[(iy + 1) * gw + ix], d = g[(iy + 1) * gw + ix + 1];
      out[y * w + x] = (a + (b - a) * sx) + ((c + (d - c) * sx) - (a + (b - a) * sx)) * sy;
    }
  }
  return out;
}

const cache = new Map();

// strength 0..1; returns { multiply, specks } canvases of w×h
export function grain(w, h, strength = 1, seed = 7) {
  const key = `${w}x${h}:${strength}:${seed}`;
  if (cache.has(key)) return cache.get(key);
  const r = rng(seed);
  const m1 = valueNoise(w, h, 90, r), m2 = valueNoise(w, h, 22, r), m3 = valueNoise(w, h, 5, r);
  const mul = document.createElement('canvas');
  mul.width = w; mul.height = h;
  const g = mul.getContext('2d');
  const img = g.createImageData(w, h);
  for (let i = 0, o = 0; i < w * h; i++, o += 4) {
    // mottling + tooth + per-pixel noise, all darkening a little
    const v = 0.55 * m1[i] + 0.3 * m2[i] + 0.15 * m3[i];
    const n = r();
    const dark = strength * (0.035 * v + 0.03 * n * n);
    const c = Math.round(255 * (1 - dark));
    img.data[o] = c; img.data[o + 1] = c; img.data[o + 2] = Math.round(c * 0.995); img.data[o + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  // fibres: short faint curves
  g.lineCap = 'round';
  const fibres = Math.round((w * h) / 9000 * strength);
  for (let i = 0; i < fibres; i++) {
    let x = r() * w, y = r() * h, a = r() * Math.PI * 2;
    g.strokeStyle = `rgba(0,0,0,${0.03 + 0.05 * r()})`;
    g.lineWidth = 0.5 + r() * 0.8;
    g.beginPath(); g.moveTo(x, y);
    const len = 6 + r() * 22;
    for (let k = 0; k < len; k += 2) { a += (r() - 0.5) * 0.5; x += Math.cos(a) * 2; y += Math.sin(a) * 2; g.lineTo(x, y); }
    g.stroke();
  }
  // specks: where the ink skipped (screen-blended, invisible on paper)
  const sp = document.createElement('canvas');
  sp.width = w; sp.height = h;
  const q = sp.getContext('2d');
  const count = Math.round((w * h) / 1400 * strength);
  for (let i = 0; i < count; i++) {
    const a = 0.12 + 0.3 * r();
    q.fillStyle = `rgba(255,255,255,${a})`;
    const sz = r() < 0.85 ? 1 : 2;
    q.fillRect((r() * w) | 0, (r() * h) | 0, sz, sz);
  }
  const out = { multiply: mul, specks: sp };
  cache.set(key, out);
  return out;
}

// lay grain over whatever is already drawn on ctx
export function applyGrain(ctx, w, h, strength = 1, seed = 7) {
  const { multiply, specks } = grain(w, h, strength, seed);
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.drawImage(multiply, 0, 0);
  ctx.globalCompositeOperation = 'screen';
  ctx.drawImage(specks, 0, 0);
  ctx.restore();
}

// data URL of a tile for CSS overlays on the live panels
export function grainTile(size = 512, strength = 1) {
  return grain(size, size, strength, 11).multiply.toDataURL();
}
