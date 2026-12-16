// PORE — raymarched porous specimens printed in 1-bit.
// One fragment shader, three renderings:
//   mode 0  dither   lit volume as ordered + stochastic dots on paper
//   mode 1  ink      flat silhouette, paper colour on dark ground
//   mode 2  contour  1-pixel isolines of a warped field, bent by the form

import { DITHERS, blueNoise, diffuse } from './dither.js';

const VERT = `#version 300 es
in vec2 a;
void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAG_T = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2  uRes;
uniform float uTime;    // seconds; all motion repeats every LOOP seconds
#define LOOP 36.0
#define TAU 6.2831853
uniform int   uMode;
uniform float uSeed;
uniform float uLight;   // key light angle, radians
uniform vec3  uPaper;
uniform vec3  uInk;
uniform float uBands;   // contour density
uniform int   uDither;  // 0 stipple 1-3 bayer 2/4/8, 4 blue, 5 hatch, 6 halftone, 99 tone out (CPU)
uniform float uTone;    // gamma on the shaded tone
uniform float uCell;    // halftone / hatch period in printed pixels
uniform sampler2D uBlue;
uniform int   uInkStyle; // 0 silhouette 1 negative 2 outline 3 inset 4 bands
uniform vec3  uCrop;     // xy centre in view space, z zoom (1 = whole plate)

mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotZ(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }

float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

// Bayer threshold for a 2^n × 2^n matrix, built from the bits of x and y
float bayer(vec2 p, int n){
  ivec2 q = ivec2(p);
  int v = 0;
  for (int i = 0; i < n; i++){
    int bx = (q.x >> i) & 1, by = (q.y >> i) & 1;
    int sh = 2 * (n - 1 - i);
    v |= (((bx ^ by) << 1) | by) << sh;
  }
  return (float(v) + 0.5) / float(1 << (2 * n));
}

// cheap smooth 3D wobble, seeded
float wob(vec3 p){
  vec3 s = vec3(uSeed * 1.7, uSeed * 2.3, uSeed * 0.9);
  return sin(p.x * 1.9 + s.x) * sin(p.y * 2.1 + s.y) * sin(p.z * 1.7 + s.z)
       + 0.5 * sin(p.x * 3.7 - p.z * 2.9 + s.y) * sin(p.y * 3.3 + s.x);
}

float smax(float a, float b, float k){ float h = clamp(0.5 - 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) + k * h * (1.0 - h); }

float smin(float a, float b, float k){ float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0); return mix(b, a, h) - k * h * (1.0 - h); }
float sdEllipsoid(vec3 p, vec3 r){ float k0 = length(p / r), k1 = length(p / (r * r)); return k0 * (k0 - 1.0) / k1; }
float sdCapsule(vec3 p, vec3 a, vec3 b, float r){ vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0); return length(pa - ba * h) - r; }
vec3 hash33(vec3 p){ p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.xxy + p.yxx) * p.zyx); }
// F2 - F1 of a 3D cellular field: ~0 on cell walls, large in cell middles
float cellEdge(vec3 p){
  vec3 i = floor(p), f = fract(p);
  float f1 = 9.0, f2 = 9.0;
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++){
    vec3 g = vec3(x, y, z);
    vec3 o = hash33(i + g + uSeed * 0.013);
    float d = length(g + o - f);
    if (d < f1){ f2 = f1; f1 = d; } else if (d < f2) f2 = d;
  }
  return f2 - f1;
}

// ---- specimen ----
/*SDF*/
vec3 nrm(vec3 p){
  vec2 e = vec2(0.0015, 0.0);
  return normalize(vec3(sdf(p + e.xyy) - sdf(p - e.xyy),
                        sdf(p + e.yxy) - sdf(p - e.yxy),
                        sdf(p + e.yyx) - sdf(p - e.yyx)));
}

float ao(vec3 p, vec3 n){
  float occ = 0.0, w = 1.0;
  for (int i = 1; i <= 5; i++){
    float h = 0.06 * float(i);
    occ += w * (h - sdf(p + n * h));
    w *= 0.7;
  }
  return clamp(1.0 - 2.6 * occ, 0.0, 1.0);
}

// returns t (or -1), writes the object-space hit point
// closest the last ray came to the surface (for outlines on a miss)
float gMinD = 1e9;

float march(vec3 ro, vec3 rd, mat3 R, out vec3 hit){
  float t = 1.6;
  gMinD = 1e9;
  for (int i = 0; i < 140; i++){
    vec3 p = R * (ro + rd * t);
    float d = sdf(p);
    gMinD = min(gMinD, d);
    if (d < 0.0012){ hit = p; return t; }
    t += d * 0.6;
    if (t > 4.6) break;
  }
  return -1.0;
}

// does the ray hit the form eroded by e? (an inset of the silhouette)
bool marchE(vec3 ro, vec3 rd, mat3 R, float e){
  float t = 1.6;
  for (int i = 0; i < 120; i++){
    float d = sdf(R * (ro + rd * t)) + e;
    if (d < 0.0015) return true;
    t += d * 0.6;
    if (t > 4.6) break;
  }
  return false;
}

// warped 2D field for the contour plate background
float field2(vec2 u){
  float t = uTime * TAU / LOOP;                       // whole turns only: seamless
  vec2 w = vec2(sin(u.y * 2.3 + t + uSeed), cos(u.x * 1.9 - 2.0 * t + uSeed * 0.7));
  u += 0.45 * w;
  return sin(u.x * 1.6 + sin(u.y * 1.2 + t)) + 0.8 * cos(u.y * 1.4 - u.x * 0.6 + uSeed);
}

void main(){
  vec2 px = gl_FragCoord.xy;
  vec2 uv = (2.0 * px - uRes) / min(uRes.x, uRes.y) / uCrop.z + uCrop.xy;

  vec3 ro = vec3(0.0, 0.0, 3.3);
  vec3 rd = normalize(vec3(uv * 0.44, -1.0));
  float t = uTime * TAU / LOOP;                       // one full turn per loop
  mat3 R = rotX(0.22 + 0.22 * sin(2.0 * t)) * rotY(0.55 * sin(t)) * rotZ(t);
  mat3 Ri = transpose(R);

  vec3 hp;
  float th = march(ro, rd, R, hp);

  // world size of one device pixel at the specimen's depth
  float wpp = 2.0 / min(uRes.x, uRes.y) / uCrop.z * 0.44 * 3.3;

  if (uMode == 1 && uInkStyle != 4){
    bool on;
    if (uInkStyle == 1) on = th < 0.0;                        // negative: form is ink
    else if (uInkStyle == 2) on = th < 0.0 && gMinD < wpp * 4.5; // outline: a halo on misses
    else if (uInkStyle == 3) on = th > 0.0 &&                  // inset: inner line
         !(marchE(ro, rd, R, wpp * 9.0) && !marchE(ro, rd, R, wpp * 14.0));
    else on = th > 0.0;                                       // silhouette
    o = vec4(on ? uPaper : uInk, 1.0);
    return;
  }

  float lum = 1.0;
  float surf = 0.0;
  if (th > 0.0){
    vec3 n = nrm(hp);
    vec3 nw = Ri * n;                                // world-space normal
    vec3 l = normalize(vec3(cos(uLight), sin(uLight), 0.55));
    float dif = max(dot(nw, l), 0.0);
    float a = ao(hp, n);
    float fres = pow(1.0 - max(dot(nw, -rd), 0.0), 3.0);
    lum = 0.04 + 0.95 * dif * (0.35 + 0.65 * a) + 0.12 * fres * dif;
    lum *= mix(0.55, 1.0, a);
    lum = 0.06 + 0.84 * pow(clamp(lum, 0.0, 1.0), 0.85);
    surf = 1.0;
  }

  if (uMode == 1){                                   // ink bands: posterised tone
    bool on = th > 0.0 && fract(lum * uBands * 0.5) < 0.5;
    o = vec4(on ? uPaper : uInk, 1.0);
    return;
  }

  if (uMode == 0){                                   // dither
    lum = pow(lum, uTone);
    if (uDither == 99){                              // hand the tone to JS
      o = vec4(vec3(surf > 0.5 ? min(lum, 0.995) : 1.0), 1.0);
      return;
    }
    float d = 1.0 - lum;                             // darkness
    bool dot_;
    if (uDither == 5){                               // hatch, crossed in the dark
      float P = uCell + 2.0;
      float a = mod(px.x + px.y, P), b = mod(px.x - px.y + 4096.0, P);
      dot_ = a < d * P * 0.9 || (d > 0.55 && b < (d - 0.55) * P * 1.6);
    } else if (uDither == 6){                        // square halftone
      float C = uCell;
      vec2 f = abs(mod(px, C) - 0.5 * (C - 1.0) - 0.5);
      dot_ = max(f.x, f.y) + 0.5 <= 0.5 * C * sqrt(d) + 0.25;
    } else {
      float thr;
      if (uDither == 1) thr = bayer(px, 1);
      else if (uDither == 2) thr = bayer(px, 2);
      else if (uDither == 3) thr = bayer(px, 3);
      else if (uDither == 4) thr = texelFetch(uBlue, ivec2(mod(px, 64.0)), 0).r;
      else thr = mix(bayer(px, 3), hash12(px + floor(uSeed * 97.0)), 0.35);
      dot_ = lum < thr;
    }
    o = vec4(surf > 0.5 && dot_ ? uInk : uPaper, 1.0);
    return;
  }

  // contour: isolines of a field. On the form the field follows its shading
  // plus an object-space wobble, so lines crowd in the shadowed holes.
  float f = surf > 0.5 ? lum * 2.2 + 0.35 * wob(hp * 1.6) + 3.0
                       : field2(uv * 1.3);
  float v = f * uBands;
  float w = fwidth(v);
  bool line_ = fract(v) < w;                       // ~1 pixel, aliased
  o = vec4(line_ ? uPaper : uInk, 1.0);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
  return s;
}

const UNIFORMS = ['uRes', 'uTime', 'uMode', 'uSeed', 'uLight', 'uPaper', 'uInk', 'uBands', 'uDither', 'uTone', 'uCell', 'uBlue', 'uInkStyle', 'uCrop'];

export function makeView(canvas, mode) {
  // the dither view draws GL offscreen, then copies (GPU kinds) or
  // diffuses the read-back tone (CPU kinds) into the visible 2D canvas
  const glc = mode === 0 ? document.createElement('canvas') : canvas;
  const ctx2 = mode === 0 ? canvas.getContext('2d') : null;
  const gl = glc.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 not available');
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  // blue-noise mask on texture unit 0
  const bn = blueNoise();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, bn.N, bn.N, 0, gl.RED, gl.UNSIGNED_BYTE, bn.data);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  let prog = null, px = null, img = null, tone = null;
  const U = {};

  return {
    canvas,
    setKind(glsl) {
      const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_T.replace('/*SDF*/', glsl));
      const next = gl.createProgram();
      gl.attachShader(next, vs);
      gl.attachShader(next, fs);
      gl.linkProgram(next);
      if (!gl.getProgramParameter(next, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(next));
      gl.deleteShader(fs);
      if (prog) gl.deleteProgram(prog);
      prog = next;
      gl.useProgram(prog);
      const loc = gl.getAttribLocation(prog, 'a');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
      for (const n of UNIFORMS) U[n] = gl.getUniformLocation(prog, n);
    },
    // pix: size of one printed pixel in CSS px (ink view ignores it)
    resize(pix) {
      const r = canvas.getBoundingClientRect();
      const scale = mode === 1 ? Math.min(devicePixelRatio, 2) : 1 / pix;
      canvas.width = glc.width = Math.max(8, Math.round(r.width * scale));
      canvas.height = glc.height = Math.max(8, Math.round(r.height * scale));
      px = img = tone = null;
    },
    // fixed size, for offscreen export views
    setSize(w, h) {
      canvas.width = glc.width = w;
      canvas.height = glc.height = h;
      px = img = tone = null;
    },
    dispose() { gl.getExtension('WEBGL_lose_context')?.loseContext(); },
    draw(s) {
      if (!prog) return;
      const d = mode === 0 ? DITHERS.find((k) => k.id === s.dither) ?? DITHERS[0] : null;
      gl.viewport(0, 0, glc.width, glc.height);
      gl.uniform2f(U.uRes, glc.width, glc.height);
      gl.uniform1f(U.uTime, s.time);
      gl.uniform1i(U.uMode, mode);
      gl.uniform1f(U.uSeed, s.seed);
      gl.uniform1f(U.uLight, s.light);
      gl.uniform3fv(U.uPaper, s.paper);
      gl.uniform3fv(U.uInk, s.ink);
      gl.uniform1f(U.uBands, s.bands);
      gl.uniform1i(U.uDither, d ? (d.cpu ? 99 : d.gpu) : 0);
      gl.uniform1f(U.uTone, s.tone);
      gl.uniform1f(U.uCell, s.cell);
      gl.uniform1i(U.uBlue, 0);
      gl.uniform1i(U.uInkStyle, INKS.findIndex((k) => k.id === s.inkStyle));
      gl.uniform3fv(U.uCrop, s.crop ?? [0, 0, 1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (mode !== 0) return;
      if (!d.cpu) { ctx2.drawImage(glc, 0, 0); return; }
      const w = glc.width, h = glc.height;
      px ??= new Uint8Array(w * h * 4);
      tone ??= new Float32Array(w * h);
      img ??= ctx2.createImageData(w, h);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      for (let y = 0; y < h; y++) {                 // GL rows are bottom-up
        const src = (h - 1 - y) * w * 4, dst = y * w;
        for (let x = 0; x < w; x++) tone[dst + x] = px[src + x * 4] / 255;
      }
      const ink = diffuse(tone, w, h, d.cpu);
      const P = s.paper.map((c) => c * 255), I = s.ink.map((c) => c * 255);
      for (let i = 0, o = 0; i < w * h; i++, o += 4) {
        const c = ink[i] ? I : P;
        img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
      }
      ctx2.putImageData(img, 0, 0);
    },
  };
}

export const LOOP = 36;   // seconds, must match the shader

export const INKS = [
  { id: 'silhouette', name: 'silhouette', note: 'paper form on a dark ground' },
  { id: 'negative',   name: 'negative',   note: 'ink form on paper' },
  { id: 'outline',    name: 'outline',    note: 'a line around the form and every hole' },
  { id: 'inset',      name: 'inset line', note: 'a line drawn inside the form; thin parts lose it' },
  { id: 'bands',      name: 'tone bands', note: 'shading posterised into flat stripes' },
];

export const PALETTES = {
  mono:   { paper: '#d9d9d6', ink: '#0b0b0b' },
  violet: { paper: '#d6d6dc', ink: '#7a12f0' },
  signal: { paper: '#3cff14', ink: '#1414e6' },
};

export const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
