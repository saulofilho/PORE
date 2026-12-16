// Minimal GIF89a writer for two-colour frames (paper / ink).
// LZW scheme as in the GIF89a spec, same as the one used in CHROME BLEED.

class Bytes {
  constructor() { this.buf = new Uint8Array(1 << 16); this.n = 0; }
  grow(k) {
    if (this.n + k <= this.buf.length) return;
    let m = this.buf.length; while (m < this.n + k) m *= 2;
    const b = new Uint8Array(m); b.set(this.buf.subarray(0, this.n)); this.buf = b;
  }
  byte(v) { this.grow(1); this.buf[this.n++] = v & 255; }
  u16(v) { this.byte(v); this.byte(v >> 8); }
  str(s) { for (const c of s) this.byte(c.charCodeAt(0)); }
  bytes(src, a, b) { this.grow(b - a); this.buf.set(src.subarray(a, b), this.n); this.n += b - a; }
}

function lzw(px, minCode, o) {
  const clear = 1 << minCode, eoi = clear + 1;
  let size = minCode + 1, next = eoi + 1, dict = new Map();
  const out = new Bytes();
  let cur = 0, nb = 0;
  const emit = (c) => { cur |= c << nb; nb += size; while (nb >= 8) { out.byte(cur & 255); cur >>>= 8; nb -= 8; } };
  emit(clear);
  let prefix = px[0];
  for (let i = 1; i < px.length; i++) {
    const k = px[i], key = (prefix << 8) | k, hit = dict.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) { emit(clear); dict = new Map(); size = minCode + 1; next = eoi + 1; }
    else { if (next >= (1 << size)) size++; dict.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(eoi);
  if (nb > 0) out.byte(cur & 255);
  o.byte(minCode);
  for (let i = 0; i < out.n; i += 255) {
    const len = Math.min(255, out.n - i);
    o.byte(len); o.bytes(out.buf, i, i + len);
  }
  o.byte(0);
}

// colours: [[r,g,b] paper, [r,g,b] ink]; frames are Uint8Array of 0 (paper) / 1 (ink)
export class GifWriter {
  constructor(w, h, colours, delayCs) {
    this.w = w; this.h = h; this.delay = delayCs;
    const o = this.o = new Bytes();
    o.str('GIF89a'); o.u16(w); o.u16(h);
    o.byte(0xf1); o.byte(0); o.byte(0);                        // global table, 4 entries
    for (let i = 0; i < 4; i++) { const c = colours[i] || [0, 0, 0]; o.byte(c[0]); o.byte(c[1]); o.byte(c[2]); }
    o.byte(0x21); o.byte(0xff); o.byte(11); o.str('NETSCAPE2.0'); o.byte(3); o.byte(1); o.u16(0); o.byte(0);
  }
  frame(idx) {
    const o = this.o;
    o.byte(0x21); o.byte(0xf9); o.byte(4); o.byte(0x04); o.u16(this.delay); o.byte(0); o.byte(0);
    o.byte(0x2c); o.u16(0); o.u16(0); o.u16(this.w); o.u16(this.h); o.byte(0);
    lzw(idx, 2, o);
  }
  end() { this.o.byte(0x3b); return this.o.buf.slice(0, this.o.n); }
}
