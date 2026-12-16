// Zoom plates: a close-up of the dither panel with huge printed pixels,
// in a black frame, on grained paper. The crop samples the specimen on the
// same printed grid as the main panel, so a plate is a true enlargement.

import { makeView } from './pore.js';
import { applyGrain } from './grain.js';

export const DOTS = ['gap', 'square', 'round'];

// paint a printed-pixel mask as big dots onto ctx
export function paintDots(ctx, mask, w, h, cellPx, dot, paper, ink) {
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, w * cellPx, h * cellPx);
  ctx.fillStyle = ink;
  const g = dot === 'gap' ? Math.max(1, Math.round(cellPx * 0.16)) : 0;
  const r = cellPx * 0.44;
  ctx.beginPath();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!mask[y * w + x]) continue;
    if (dot === 'round') { ctx.moveTo(x * cellPx + cellPx / 2 + r, y * cellPx + cellPx / 2); ctx.arc(x * cellPx + cellPx / 2, y * cellPx + cellPx / 2, r, 0, Math.PI * 2); }
    else ctx.rect(x * cellPx + g / 2, y * cellPx + g / 2, cellPx - g, cellPx - g);
  }
  ctx.fill();
}

// one crop as a mask. centre = view-space uv, panelRes = printed pixels
// across the main panel, cols×rows = printed pixels in the crop
export function cropMask(view, s, centre, panelRes, cols, rows, c2) {
  view.setSize(cols, rows);
  view.draw({ ...s, crop: [centre[0], centre[1], panelRes / Math.min(cols, rows)] });
  c2.width = cols; c2.height = rows;
  const g = c2.getContext('2d', { willReadFrequently: true });
  g.drawImage(view.canvas, 0, 0);
  const d = g.getImageData(0, 0, cols, rows).data;
  const I = s.ink.map((c) => c * 255), P = s.paper.map((c) => c * 255);
  const m = new Uint8Array(cols * rows);
  for (let i = 0, o = 0; i < m.length; i++, o += 4) {
    const di = (d[o] - I[0]) ** 2 + (d[o + 1] - I[1]) ** 2 + (d[o + 2] - I[2]) ** 2;
    const dp = (d[o] - P[0]) ** 2 + (d[o + 1] - P[1]) ** 2 + (d[o + 2] - P[2]) ** 2;
    m[i] = di < dp ? 1 : 0;
  }
  return m;
}

const hexOf = (rgb) => '#' + rgb.map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('');

// opens the plate dialog; getState() returns the live state each frame
export function openPlate({ glsl, centre, panelRes, getState, onClose }) {
  const dlg = document.createElement('div');
  dlg.className = 'plate';
  dlg.innerHTML = `
    <div class="plate-frame"><canvas></canvas></div>
    <div class="plate-bar">
      <span class="spec">plate</span>
      <label>zoom <input type="range" min="2" max="16" step="1" value="8"></label>
      <label>dot <select>${DOTS.map((d) => `<option>${d}</option>`).join('')}</select></label>
      <label><input type="checkbox" checked> grain</label>
      <button data-a="save">save png</button>
      <button data-a="close">close</button>
      <span class="spec plate-info"></span>
    </div>`;
  document.body.append(dlg);
  const cv = dlg.querySelector('canvas');
  const zoom = dlg.querySelector('input[type=range]');
  const dot = dlg.querySelector('select');
  const grainOn = dlg.querySelector('input[type=checkbox]');
  const info = dlg.querySelector('.plate-info');
  const view = makeView(document.createElement('canvas'), 0);
  view.setKind(glsl);
  const c2 = document.createElement('canvas');
  let alive = true;

  const W = 900, H = 600;                         // plate in CSS px, 3:2 like the references
  function frame() {
    if (!alive) return;
    const s = getState();
    const z = +zoom.value;
    const cellPx = Math.round(z * s.pixel);       // printed pixel → plate px
    const cols = Math.ceil(W / cellPx), rows = Math.ceil(H / cellPx);
    const dpr = Math.min(devicePixelRatio, 2);
    const cw = Math.round(W * dpr), ch = Math.round(H * dpr);
    if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
    const m = cropMask(view, s, centre, panelRes, cols, rows, c2);
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    paintDots(g, m, cols, rows, cellPx, dot.value, hexOf(s.paper), hexOf(s.ink));
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (grainOn.checked) applyGrain(g, cw, ch, 1);
    info.textContent = `×${z} · ${cols}×${rows} printed px`;
    requestAnimationFrame(frame);
  }
  function close() {
    alive = false;
    view.dispose();
    dlg.remove();
    removeEventListener('keydown', key);
    onClose?.();
  }
  const key = (e) => { if (e.key === 'Escape') close(); };
  addEventListener('keydown', key);
  dlg.addEventListener('click', (e) => {
    const a = e.target.dataset?.a;
    if (a === 'close' || e.target === dlg) close();
    if (a === 'save') cv.toBlob((b) => {
      const l = document.createElement('a');
      l.href = URL.createObjectURL(b);
      l.download = `pore-plate-x${zoom.value}.png`;
      l.click();
      setTimeout(() => URL.revokeObjectURL(l.href), 10000);
    }, 'image/png');
  });
  requestAnimationFrame(frame);
  return { close, dlg };
}
