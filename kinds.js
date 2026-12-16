// PORE bestiary. Each kind is one GLSL `float sdf(vec3 p)` dropped into the
// shader template. Helpers available: smin, smax, sdEllipsoid, sdCapsule,
// wob (seeded wobble), cellEdge (F2-F1 cellular), uSeed.
// Shapes sit inside a radius ~1.2 ball, facing +z.

export const KINDS = [
  {
    id: 'knot', name: 'pierced knot',
    note: 'lobed thick disc, three through-holes, gyroid skin',
    glsl: `
float sdf(vec3 p){
  float a = atan(p.y, p.x);
  float R = 1.0 + 0.11 * cos(5.0 * a + uSeed) + 0.05 * cos(3.0 * a - uSeed * 1.3);
  float th = 0.42 + 0.10 * sin(2.0 * a + uSeed * 0.7) + 0.06 * p.x;
  float d = sdEllipsoid(p, vec3(R, R, th));
  for (int i = 0; i < 3; i++){
    float fi = float(i);
    float ang = fi * 2.094 + uSeed * 0.61;
    vec2 c = vec2(cos(ang), sin(ang)) * (0.46 + 0.06 * sin(uSeed + fi * 1.7));
    vec2 tilt = 0.12 * vec2(sin(fi * 2.3 + uSeed), cos(fi * 1.9 + uSeed));
    float rh = 0.29 + 0.05 * sin(fi * 3.1 + uSeed * 1.9);
    d = smax(d, -(length(p.xy - c - tilt * p.z) - rh), 0.16);
  }
  float ang = uSeed * 1.37 + 1.0;
  vec3 dc = vec3(cos(ang) * 0.78, sin(ang) * 0.78, th * 0.9);
  d = smax(d, -(length(p - dc) - 0.16), 0.08);
  vec3 q = p * 3.2 + uSeed * 0.3;
  return d + 0.025 * dot(sin(q), cos(q.zxy)) + 0.03 * wob(p * 1.4);
}`,
  },
  {
    id: 'gyroid', name: 'gyroid sponge',
    note: 'thin gyroid sheet held inside a soft ball',
    glsl: `
float sdf(vec3 p){
  float ball = sdEllipsoid(p, vec3(1.05, 1.0, 0.55)) - 0.06 * wob(p * 0.9);
  // ~2 periods across the ball, thin sheet: the gaps let light through
  float k = 4.2;
  vec3 q = p * k + vec3(uSeed * 0.37, uSeed * 0.11, uSeed * 0.53);
  float g = dot(sin(q), cos(q.zxy)) / k;
  return smax(ball, abs(g) - 0.075, 0.05) * 0.7;
}`,
  },
  {
    id: 'schwarz', name: 'schwarz bone',
    note: 'Schwarz-P cell, four tubes stretched to bulbs',
    glsl: `
float sdf(vec3 p){
  float s = 1.0 + 0.15 * sin(uSeed);
  vec3 q = p * 2.4 * s + vec3(3.14159, 3.14159, 3.14159);
  float sp = (cos(q.x) + cos(q.y) + cos(0.55 * q.z)) / (2.4 * s);
  float shell = abs(sp) - 0.13;
  float box = sdEllipsoid(p, vec3(1.05, 1.05, 0.55));
  float d = smax(box, shell, 0.12);
  // outward bulbs on the diagonals: the stretched tips of the references
  float tw = uSeed * 0.4;
  for (int i = 0; i < 4; i++){
    float a = float(i) * 1.5708 + 0.785 + tw;
    vec3 tip = vec3(cos(a), sin(a), 0.0) * 1.25;
    d = smin(d, sdCapsule(p, tip * 0.55, tip, 0.07) , 0.18);
    d = smin(d, length(p - tip) - 0.1, 0.06);
  }
  return d * 0.8 + 0.015 * wob(p * 3.0);
}`,
  },
  {
    id: 'cog', name: 'cog ring',
    note: 'fat torus with seven knuckles and a skewed eye',
    glsl: `
float sdf(vec3 p){
  float a = atan(p.y, p.x);
  float R = 0.72 + 0.05 * sin(2.0 * a + uSeed);
  float r = 0.30 + 0.06 * cos(7.0 * a + uSeed * 0.8) + 0.04 * sin(3.0 * a - uSeed);
  vec2 q = vec2(length(p.xy) - R, p.z * 1.25);
  float d = length(q) - r;
  // the eye is off-centre: thicken one side into a web with small holes
  float web = sdEllipsoid(p - vec3(0.42, -0.2, 0.0), vec3(0.36, 0.34, 0.13));
  float holes = length(p.xy - vec2(0.45, -0.22)) - 0.1;
  holes = min(holes, length(p.xy - vec2(0.55, 0.02)) - 0.06);
  web = smax(web, -holes, 0.06);
  d = smin(d, web, 0.18);
  return d + 0.02 * wob(p * 2.5);
}`,
  },
  {
    id: 'membrane', name: 'stretched membrane',
    note: 'saddle sheet pulled to four bulbed tips, cell holes',
    glsl: `
float sdf(vec3 p){
  p *= 1.18;
  float tw = uSeed * 0.3;
  float c = cos(tw), s = sin(tw);
  p.xy = mat2(c, -s, s, c) * p.xy;
  // saddle: the sheet bends as if pulled by its corners
  float z = p.z - 0.28 * (p.x * p.x - p.y * p.y);
  float a = atan(p.y, p.x);
  float rr = length(p.xy);
  // concave four-point outline
  float R = 0.55 + 0.72 * pow(abs(cos(2.0 * a)), 5.0);
  float out2 = rr - R;
  float thick = 0.06 + 0.05 * smoothstep(1.2, 0.2, rr);
  float d = smax(abs(z) - thick, out2, 0.08);
  // cell holes in the body
  float e = cellEdge(vec3(p.xy * 2.6, 0.5));
  float holes = (e - 0.3) * 0.3;
  d = smax(d, min(holes, 0.6 - rr), 0.03);   // holes only inside the body
  // bulbs on the tips
  for (int i = 0; i < 4; i++){
    float b = float(i) * 1.5708;
    vec2 t = vec2(cos(b), sin(b)) * 1.24;
    vec3 tip = vec3(t, 0.28 * (t.x * t.x - t.y * t.y));
    d = smin(d, length(p - tip) - 0.08, 0.12);
  }
  return d * 0.7 / 1.18;
}`,
  },
  {
    id: 'voronoi', name: 'voronoi shell',
    note: 'hollow lumpy ball, skin eaten down to its cell walls',
    glsl: `
float sdf(vec3 p){
  float r = 0.95 + 0.08 * wob(p * 1.1);
  float shell = abs(length(p) - r) - 0.055;
  float e = cellEdge(p * 2.2 + uSeed * 0.21);
  return smax(shell, (e - 0.09) * 0.42, 0.03) * 0.85;
}`,
  },
  {
    id: 'rock', name: 'porous rock',
    note: 'flattened stone, noise-carved tunnels, crater skin',
    glsl: `
float sdf(vec3 p){
  float d = sdEllipsoid(p, vec3(1.1, 0.85, 0.42)) - 0.06 * wob(p * 1.3);
  vec3 q = vec3(p.xy * 2.2, p.z * 0.3) + vec3(uSeed * 0.7, uSeed * 0.3, 0.0);   // tunnels run through the thickness
  float tunnels = wob(q) + 0.5 * wob(q * 1.9 + 4.0);
  d = smax(d, (tunnels - 0.15) * 0.3, 0.08);
  d += 0.035 * wob(p * 6.0 + 2.0) + 0.012 * wob(p * 13.0);
  return d * 0.75;
}`,
  },
  {
    id: 'coil', name: 'wave coil',
    note: 'ring that rises and falls three times, swelling as it goes',
    glsl: `
float sdf(vec3 p){
  float a = atan(p.y, p.x);
  float k = 3.0 + floor(mod(uSeed, 3.0));
  float R = 0.78 + 0.08 * sin(k * a + uSeed);
  float zz = p.z - 0.32 * sin(k * a + uSeed * 0.5);
  float r = 0.17 + 0.09 * (0.5 + 0.5 * sin(2.0 * a + uSeed));
  float d = length(vec2(length(p.xy) - R, zz)) - r;
  // a sagging web across the middle with one hole
  float web = sdEllipsoid(vec3(p.xy, p.z + 0.12 * (1.0 - dot(p.xy, p.xy))), vec3(0.82, 0.82, 0.05));
  web = smax(web, -(length(p.xy - vec2(0.15, 0.1) * sin(uSeed)) - 0.34), 0.08);
  return smin(d, web, 0.14) * 0.8;
}`,
  },
  {
    id: 'pod', name: 'pseudopod',
    note: 'six arms crawling out of a body, bulbs on every end',
    glsl: `
float sdf(vec3 p){
  float d = sdEllipsoid(p, vec3(0.42, 0.42, 0.28));
  for (int i = 0; i < 6; i++){
    float fi = float(i);
    float a = fi * 1.0472 + 0.4 * sin(fi * 2.7 + uSeed);
    float L = 0.7 + 0.35 * fract(sin(fi * 12.9 + uSeed) * 43758.5);
    vec3 tip = vec3(cos(a) * L, sin(a) * L, 0.15 * sin(fi * 1.3 + uSeed));
    vec3 mid = tip * 0.55 + vec3(-sin(a), cos(a), 0.0) * 0.12 * sin(fi + uSeed);
    float arm = min(sdCapsule(p, vec3(0.0), mid, 0.13), sdCapsule(p, mid, tip, 0.08));
    d = smin(d, arm, 0.16);
    d = smin(d, length(p - tip) - 0.15, 0.08);
  }
  return d + 0.012 * wob(p * 4.0);
}`,
  },
];
