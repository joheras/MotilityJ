// Unit tests of mask-edit.js (rasterisation, brush strokes, components, morphology, smoothing, push,
// magic wand). Run them on js/mask-edit.test.html, or from the console of the app:
// (await import("./js/mask-edit.test.js")).runTests()
import { polygonArea } from "./geometry.js";
import {
  bbox, cleanContour, fillHoles, keepLargest, magicWand, makeGrid, maskToContour, morph, offsetContour, paintStroke,
  perimeter, polygonEdit, pushContour, rasterize, resampleClosed, selfIntersects, simplifyClosed, smoothContour, strokeEdit,
} from "./mask-edit.js";

const circle = (cx, cy, r, n = 360) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
const square = (x, y, a) => [[x, y], [x + a, y], [x + a, y + a], [x, y + a]];
const sum = (m) => m.reduce((a, b) => a + b, 0);
const maxDistToCircle = (pts, cx, cy, r) => Math.max(...pts.map(([x, y]) => Math.abs(Math.hypot(x - cx, y - cy) - r)));

export function runTests() {
  const results = [];
  const close = (name, got, want, tol) => results.push({ name, ok: got != null && Math.abs(got - want) <= tol, got, want });
  const check = (name, ok, got = ok) => results.push({ name, ok: !!ok, got, want: true });
  const W = 2000, H = 2000;

  // Grid
  const g1 = makeGrid([[100, 200, 300, 260]], W, H, 2);
  check("grid covers the box at 1 cell/px", g1.s === 1 && g1.x0 === 98 && g1.y0 === 198 && g1.w === 204 && g1.h === 64, JSON.stringify(g1));
  const g2 = makeGrid([[0, 0, 2000, 2000]], W, H, 0);
  check("grid is scaled down to the budget", g2.s < 1 && g2.w * g2.h <= 1.52e6, `s=${g2.s.toFixed(3)} ${g2.w}×${g2.h}`);
  const g3 = makeGrid([[0, 0, 2000, 2000]], W, H, 0, { minScale: 1 });
  check("minScale asks for finer cells", g3.s === 1, g3.s);
  const g4 = makeGrid([[0, 0, 4000, 4000]], 4000, 4000, 0, { minScale: 1 });
  check("never above MAX_WORK_PX", g4.w * g4.h <= 4.25e6, `${g4.w}×${g4.h}`);
  check("grid is clipped to the image", makeGrid([[-50, -50, 30, 30]], W, H, 2).x0 === 0);

  // Rasterisation
  const sq = square(10, 20, 30); // covers cell centres 10.5 … 39.5 -> 30 × 30
  const gs = makeGrid([bbox(sq)], W, H, 2);
  close("square rasterises to its area", sum(rasterize(gs, sq, new Uint8Array(gs.w * gs.h))), 900, 0);
  const c = circle(500, 400, 120);
  const gc = makeGrid([bbox(c)], W, H, 2);
  const mc = rasterize(gc, c, new Uint8Array(gc.w * gc.h));
  close("circle rasterises to its area (±0.5%)", sum(mc), polygonArea(c), polygonArea(c) * 0.005);
  const bow = [[0, 0], [40, 40], [40, 0], [0, 40]]; // self-crossing bow tie: non-zero fills both lobes
  const gb = makeGrid([bbox(bow)], W, H, 2);
  close("bow tie (non-zero winding) fills both lobes", sum(rasterize(gb, bow, new Uint8Array(gb.w * gb.h))), 800, 40);

  // Round trip polygon -> mask -> polygon
  const rt = maskToContour(gc, rasterize(gc, c, new Uint8Array(gc.w * gc.h)));
  close("round trip keeps the area (±0.5%)", polygonArea(rt.contour), polygonArea(c), polygonArea(c) * 0.005);
  check("round trip stays within 1 px of the circle", maxDistToCircle(rt.contour, 500, 400, 120) < 1, maxDistToCircle(rt.contour, 500, 400, 120).toFixed(2));
  const before = rasterize(gc, c, new Uint8Array(gc.w * gc.h));
  const same = maskToContour(gc, before.slice(), c, before).contour;
  check("an unchanged mask with its outline gives back the same vertices", same.length === c.length && same.every((p, i) => Math.hypot(p[0] - c[i][0], p[1] - c[i][1]) < 0.01), same.length);

  // Components and holes
  const m = new Uint8Array(100); // 10 × 10: ring of side 5 with a hole, plus one far cell
  for (let y = 1; y <= 5; y++) for (let x = 1; x <= 5; x++) m[y * 10 + x] = 1;
  m[3 * 10 + 3] = 0; m[9 * 10 + 9] = 1;
  close("keepLargest returns the size of the ring", keepLargest(m, 10, 10), 24, 0);
  close("keepLargest drops the far cell", m[99], 0, 0);
  fillHoles(m, 10, 10);
  close("fillHoles fills the hole", m[33], 1, 0);
  close("filled ring has 25 cells", sum(m), 25, 0);

  // Brush strokes
  const base = circle(1000, 1000, 200);
  const add = strokeEdit(base, [[1200, 1000], [1300, 1000]], 30, true, W, H);
  check("brush add grows the area", polygonArea(add.contour) > polygonArea(base) + 100 * 60 * 0.8, `${polygonArea(add.contour).toFixed(0)} vs ${polygonArea(base).toFixed(0)}`);
  check("brush add reaches the end of the stroke", Math.max(...add.contour.map((p) => p[0])) > 1325, Math.max(...add.contour.map((p) => p[0])).toFixed(1));
  const has = (pts, q) => pts.some((p) => Math.abs(p[0] - q[0]) < 0.01 && Math.abs(p[1] - q[1]) < 0.01);
  check("a stroke keeps the untouched vertices exactly", base.filter((q) => q[0] < 1150).every((q) => has(add.contour, [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100])));
  check("a stroke only adds vertices where it painted", add.contour.length < base.length + 120, `${add.contour.length} (was ${base.length})`);
  let many = base;
  for (let k = 0; k < 20; k++) many = strokeEdit(many, [[1000 + 200 * Math.cos(k), 1000 + 200 * Math.sin(k)]], 8, k % 2 === 0, W, H).contour;
  check("20 small strokes stay a clean outline", many.length < base.length * 1.6 && !selfIntersects(many), many.length);
  check("20 small strokes leave the far side in place", Math.abs(polygonArea(many) - polygonArea(base)) < polygonArea(base) * 0.01, polygonArea(many).toFixed(0));
  const er = strokeEdit(base, [[1000, 700], [1000, 1300]], 20, false, W, H);
  close("erasing through the middle keeps one half", polygonArea(er.contour), polygonArea(base) / 2 - 20 * 400 / 2, polygonArea(base) * 0.04);
  check("erasing reports the dropped half", er.kept < 0.6 && er.kept > 0.4, er.kept.toFixed(3));
  const holeStroke = strokeEdit(base, [[1000, 1000]], 30, false, W, H);
  close("an erased hole inside is filled again", polygonArea(holeStroke.contour), polygonArea(base), polygonArea(base) * 0.005);
  const fromEmpty = strokeEdit([], [[300, 300], [400, 300]], 25, true, W, H);
  close("brush add on an empty outline creates a capsule", polygonArea(fromEmpty.contour), 100 * 50 + Math.PI * 625, 150);
  const far = strokeEdit(base, [[200, 200]], 10, true, W, H);
  check("a stroke away from the outline is dropped (kept < 1)", far.kept < 1 && Math.abs(polygonArea(far.contour) - polygonArea(base)) < polygonArea(base) * 0.005, far.kept.toFixed(3));
  const all = strokeEdit(square(100, 100, 20), [[110, 110]], 40, false, W, H);
  close("erasing everything leaves an empty outline", all.contour.length, 0, 0);
  const pm = new Uint8Array(400);
  paintStroke({ x0: 0, y0: 0, s: 1, w: 20, h: 20 }, pm, [[9.5, 9.5]], 3);
  close("a dot of radius 3 paints 29 cells", sum(pm), 29, 0);

  // Union / difference
  const u = polygonEdit(square(100, 100, 100), square(150, 100, 100), true, W, H);
  close("union of two overlapping squares", polygonArea(u.contour), 150 * 100, 1);
  const d = polygonEdit(square(100, 100, 100), square(150, 100, 100), false, W, H);
  close("difference of two overlapping squares", polygonArea(d.contour), 50 * 100, 1);

  // Morphology
  const mm = new Uint8Array(41 * 41); mm[20 * 41 + 20] = 1;
  morph(mm, 41, 41, 5);
  close("dilating one cell by 5 gives a disc of 81 cells", sum(mm), 81, 0);
  morph(mm, 41, 41, -5);
  close("eroding it back leaves the centre", sum(mm), 1, 0);
  const grow = offsetContour(base, 10, W, H);
  close("grow by 10 px: circle r 210", polygonArea(grow), Math.PI * 210 ** 2, Math.PI * 210 ** 2 * 0.01);
  const shrink = offsetContour(base, -10, W, H);
  close("shrink by 10 px: circle r 190", polygonArea(shrink), Math.PI * 190 ** 2, Math.PI * 190 ** 2 * 0.01);
  const notch = [[100, 100], [300, 100], [300, 300], [205, 300], [205, 200], [195, 200], [195, 300], [100, 300]]; // 10 px slit
  const closed = offsetContour(notch, 8, W, H, { close: true });
  close("fill gaps closes a 10 px slit", polygonArea(closed), 200 * 200, 200 * 200 * 0.01);
  close("fill gaps leaves a plain square alone", polygonArea(offsetContour(square(100, 100, 200), 8, W, H, { close: true })), 40000, 40);

  // Polygon tools
  const rs = resampleClosed(square(0, 0, 100), 10);
  close("resample a square every 10 px -> 40 points", rs.length, 40, 0);
  close("resampled points keep the perimeter", perimeter(rs), 400, 1e-6);
  close("simplifyClosed reduces a dense square to 4 corners", simplifyClosed(rs, 0.1).length, 4, 0);
  const wobbly = Array.from({ length: 720 }, (_, i) => {
    const t = (2 * Math.PI * i) / 720, r = 200 + 6 * Math.sin(40 * t);
    return [1000 + r * Math.cos(t), 1000 + r * Math.sin(t)];
  });
  const sm = smoothContour(wobbly, 12);
  check("smooth removes the wobble", maxDistToCircle(sm, 1000, 1000, 200) < 1.5, maxDistToCircle(sm, 1000, 1000, 200).toFixed(2));
  close("smooth keeps the area", polygonArea(sm), polygonArea(wobbly), polygonArea(wobbly) * 0.003);
  const pushed = pushContour(base, [1200, 1000], [20, 0], 40);
  close("push moves the vertex under the brush by delta", Math.max(...pushed.map((p) => p[0])), 1220, 0.5);
  check("push leaves far vertices alone", pushed.some((p) => Math.abs(p[0] - 800) < 1e-9 && Math.abs(p[1] - 1000) < 1e-9));
  const steps = pushed.map((p, i) => Math.hypot(p[0] - pushed[(i + 1) % pushed.length][0], p[1] - pushed[(i + 1) % pushed.length][1]));
  const nearSteps = steps.filter((_, i) => Math.hypot(pushed[i][0] - 1200, pushed[i][1] - 1000) < 60);
  check("push keeps the edges near the brush short", Math.max(...nearSteps) <= 11, Math.max(...nearSteps).toFixed(2));
  check("a bow tie self-intersects", selfIntersects(bow));
  check("a circle does not", !selfIntersects(base));
  const cleaned = cleanContour([[100, 100], [200, 100], [200, 200], [150, 200], [150, 50], [140, 50], [140, 200], [100, 200]], W, H);
  check("cleanContour returns a simple polygon", cleaned.length >= 4 && !selfIntersects(cleaned), cleaned.length);

  // Magic wand: bright disc on a dark background with noise, inside a "plate"
  const ww = 200, wh = 150, gray = new Float32Array(ww * wh), allowed = new Uint8Array(ww * wh);
  for (let y = 0; y < wh; y++) for (let x = 0; x < ww; x++) {
    const i = y * ww + x;
    gray[i] = (Math.hypot(x - 80, y - 70) < 30 ? 180 : 60) + ((x * 7 + y * 13) % 9) - 4;
    allowed[i] = x < 150 ? 1 : 0;
  }
  const wand = magicWand(gray, ww, wh, [80, 70], 20);
  close("wand selects the disc", sum(wand), Math.PI * 900, 60);
  const bg = magicWand(gray, ww, wh, [5, 5], 20, allowed);
  close("wand on the background stays in the allowed cells", sum(bg), 150 * 150 - sum(wand), 60);
  close("wand outside the allowed cells selects nothing", sum(magicWand(gray, ww, wh, [180, 5], 20, allowed)), 0, 0);

  // Speed: one stroke end on a large outline takes a few ms; the limit only catches a real regression, because
  // the test also runs before every deployment, on machines that may be busy.
  const big = circle(1000, 1000, 950, 2000);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) strokeEdit(big, [[1900, 1000], [1950, 1050]], 30, true, W, H);
  const ms = (performance.now() - t0) / 5;
  check("stroke end on a 1900 px outline < 1 s", ms < 1000, `${ms.toFixed(1)} ms`);
  const coarse = strokeEdit(big, [[1900, 1000], [1950, 1050]], 30, true, W, H);
  check("…and the outline away from the stroke keeps its vertices", coarse.grid.s < 1 && has(coarse.contour, [50, 1000]), `s=${coarse.grid.s.toFixed(2)}`);

  return { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
