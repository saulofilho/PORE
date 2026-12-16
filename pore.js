// PORE — raymarched porous specimens printed in 1-bit.
// One fragment shader, three renderings:
//   mode 0  dither   lit volume as ordered + stochastic dots on paper
//   mode 1  ink      flat silhouette, paper colour on dark ground
//   mode 2  contour  1-pixel isolines of a warped field, bent by the form

const VERT = `#version 300 es
in vec2 a;
void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

const FRAG_T = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2  uRes;
uniform float uTime;
uniform int   uMode;
uniform float uSeed;
uniform float uLight;   // key light angle, radians
uniform vec3  uPaper;
uniform vec3  uInk;
uniform float uBands;   // contour density

mat3 rotY(float a){ float c=cos(a), s=sin(a); return mat3(c,0.,-s, 0.,1.,0., s,0.,c); }
mat3 rotZ(float a){ float c=cos(a), s=sin(a); return mat3(c,s,0., -s,c,0., 0.,0.,1.); }
mat3 rotX(float a){ float c=cos(a), s=sin(a); return mat3(1.,0.,0., 0.,c,s, 0.,-s,c); }

float hash12(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }

float bayer8(vec2 p){
  ivec2 i = ivec2(mod(p, 8.0));
  int m[64] = int[64](0,32,8,40,2,34,10,42, 48,16,56,24,50,18,58,26,
                      12,44,4,36,14,46,6,38, 60,28,52,20,62,30,54,22,
                      3,35,11,43,1,33,9,41, 51,19,59,27,49,17,57,25,
                      15,47,7,39,13,45,5,37, 63,31,55,23,61,29,53,21);
  return (float(m[i.y * 8 + i.x]) + 0.5) / 64.0;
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
float march(vec3 ro, vec3 rd, mat3 R, out vec3 hit){
  float t = 1.6;
  for (int i = 0; i < 140; i++){
    vec3 p = R * (ro + rd * t);
    float d = sdf(p);
    if (d < 0.0012){ hit = p; return t; }
    t += d * 0.6;
    if (t > 4.6) break;
  }
  return -1.0;
}

// warped 2D field for the contour plate background
float field2(vec2 u){
  float t = uTime * 0.05;
  vec2 w = vec2(sin(u.y * 2.3 + t + uSeed), cos(u.x * 1.9 - t * 1.3 + uSeed * 0.7));
  u += 0.45 * w;
  return sin(u.x * 1.6 + sin(u.y * 1.2 + t)) + 0.8 * cos(u.y * 1.4 - u.x * 0.6 + uSeed);
}

void main(){
  vec2 px = gl_FragCoord.xy;
  vec2 uv = (2.0 * px - uRes) / min(uRes.x, uRes.y);

  vec3 ro = vec3(0.0, 0.0, 3.3);
  vec3 rd = normalize(vec3(uv * 0.44, -1.0));
  float t = uTime * 0.22;
  mat3 R = rotX(0.22 + 0.22 * sin(t * 0.7)) * rotY(0.55 * sin(t * 0.5)) * rotZ(t * 0.35);
  mat3 Ri = transpose(R);

  vec3 hp;
  float th = march(ro, rd, R, hp);

  if (uMode == 1){                                   // ink silhouette
    o = vec4(th > 0.0 ? uPaper : uInk, 1.0);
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

  if (uMode == 0){                                   // dither
    float thr = mix(bayer8(px), hash12(px + floor(uSeed * 97.0)), 0.35);
    bool dot_ = surf > 0.5 && lum < thr;
    o = vec4(dot_ ? uInk : uPaper, 1.0);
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

const UNIFORMS = ['uRes', 'uTime', 'uMode', 'uSeed', 'uLight', 'uPaper', 'uInk', 'uBands'];

export function makeView(canvas, mode) {
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
  if (!gl) throw new Error('WebGL2 not available');
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const vs = compile(gl, gl.VERTEX_SHADER, VERT);
  let prog = null;
  const U = {};

  return {
    canvas,
    // swap the specimen: rebuild the program with this kind's sdf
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
      canvas.width = Math.max(8, Math.round(r.width * scale));
      canvas.height = Math.max(8, Math.round(r.height * scale));
    },
    draw(s) {
      if (!prog) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(U.uRes, canvas.width, canvas.height);
      gl.uniform1f(U.uTime, s.time);
      gl.uniform1i(U.uMode, mode);
      gl.uniform1f(U.uSeed, s.seed);
      gl.uniform1f(U.uLight, s.light);
      gl.uniform3fv(U.uPaper, s.paper);
      gl.uniform3fv(U.uInk, s.ink);
      gl.uniform1f(U.uBands, s.bands);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}

export const PALETTES = {
  mono:   { paper: '#d9d9d6', ink: '#0b0b0b' },
  violet: { paper: '#d6d6dc', ink: '#7a12f0' },
  signal: { paper: '#3cff14', ink: '#1414e6' },
};

export const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
