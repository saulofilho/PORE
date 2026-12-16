# PORE — dithered sculptures

Porous 3D specimens (gyroids, holed metaballs, stretched membranes), raymarched
in WebGL and printed in 1-bit: the lit volume as ordered/stochastic dots, and
next to it the same form as a flat ink silhouette. Sibling of DITHER FLORA
(which paints 2D fields); this one has volume, light and occlusion.

English-only. Static page, no build step. Local preview: port 9033.

## Look

- Two inks only: paper `#d9d9d6` and ink `#0b0b0b`. Panels alternate in a
  checkerboard: dotted volume on paper, ink silhouette inverted on black.
- The pixel is big and honest: the dither canvas renders at 1/N resolution and
  is scaled up with `image-rendering: pixelated`.
- Third rendering, **contour**: 1-pixel aliased isolines of a warped noise
  field, crowding where the field is steep (like a pixel topographic map).
  Inside the sculpture the lines follow its surface; outside they fill the
  plate as a background field.
- Duotone palettes besides mono: violet/grey (`#7a12f0` / `#d6d6dc`),
  blue/green (`#1414e6` / `#3cff14`). Always two colours, never gradients.
- Light comes from one grazing key; holes get dense black from occlusion; the
  lit side dissolves into sparse dots, as in a hand stipple.
- All forms come from code. The reference images are style only.

## Phases

0. **First specimen** — done: pierced knot (lobed disc, through-holes), slow tumble,
   dither panel + ink panel + contour panel, pixel size / light / palette
   controls.
1. **Bestiary** — done (2026-12-15): 9 kinds in `kinds.js`, one GLSL `sdf()`
   each, swapped into the shader template (recompiled per kind). `?kind=&seed=`.
   001 pierced knot · 002 gyroid sponge · 003 schwarz bone · 004 cog ring ·
   005 stretched membrane · 006 voronoi shell · 007 porous rock · 008 wave coil
   · 009 pseudopod. Rule learned: holes must reach through the thickness
   (low-z variation, tilt < radius) or the silhouette stays closed.
2. **Dither set** — done (2026-12-15): `dither.js`. GPU: stipple, Bayer 2/4/8,
   blue noise (64×64 void-and-cluster made at load), hatch, square halftone.
   CPU: real Atkinson and Floyd–Steinberg on the read-back tone (the dither
   view renders GL offscreen and shows a 2D canvas). Tone and cell controls,
   `&dither=` in the URL.
3. **Ink set** — done (2026-12-15): silhouette, negative, outline (min ray
   distance on a miss), inset line (two eroded marches), tone bands. `&ink=`.
4. **Export** — done (2026-12-15): `export.js` + `gif.js`. Offscreen rigs at a
   fixed printed size; PNG (ink panel rendered at output size), SVG (row runs;
   ink traced by marching squares + RDP, even-odd), GIF of one 36 s turn
   (motion made periodic), 3×3 contact sheet incl. `checker` target.
5. **Zoom plates** — done (2026-12-15): `uCrop` in the shader; click the
   dither panel for a live framed plate (×2–×16, gap/square/round dots);
   `grain.js` paper (multiply + fibres + specks) on panels, plates, sheets;
   detail sheet export (6 crops chosen inside the form by summed-area tables).
6. **Release** — done (2026-12-16): `assets/` built by `tools/make-assets.js`
   from the page (hero GIF, violet contour GIF, bestiary, dithers, inks,
   plate, detail sheet); favicons 32/180/512, canonical URL, Open Graph and
   Twitter card with `og.png` 1200×630; footer link to the repo; `.nojekyll`.
   Pages: the user enables Deploy from branch `main` / root →
   https://saulofilho.github.io/PORE/
