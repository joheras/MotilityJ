// Unit tests of measure.js against shapes with known measurements. Run them on js/measure.test.html,
// or from the console of the app: (await import("./js/measure.test.js")).runTests()
import { centroid, circularity, convexHull, equivalentDiameter, feret, measure, perimeter } from "./measure.js";
import { polygonArea, fileMmPerPx, mmPerPx, scaleDisagreement, scaleSource } from "./geometry.js";

const circle = (cx, cy, r, n = 720) => Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
const ellipse = (cx, cy, a, b, n = 2000, rot = 0) => Array.from({ length: n }, (_, i) => {
  const t = (2 * Math.PI * i) / n, x = a * Math.cos(t), y = b * Math.sin(t);
  return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
});
// Ramanujan's approximation of the perimeter of an ellipse.
const ellipsePerimeter = (a, b) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));

export function runTests() {
  const results = [];
  const close = (name, got, want, tol) => {
    const ok = got != null && Math.abs(got - want) <= tol;
    results.push({ name, ok, got, want });
  };

  // Circle r = 100
  const c = circle(300, 200, 100);
  close("circle area", polygonArea(c), Math.PI * 1e4, 1e4 * 0.001);
  close("circle perimeter", perimeter(c), 2 * Math.PI * 100, 0.1);
  close("circle circularity", circularity(polygonArea(c), perimeter(c)), 1, 1e-3);
  close("circle Feret max", feret(c).max, 200, 0.01);
  close("circle Feret min", feret(c).min, 200, 0.01);
  close("circle centroid x", centroid(c)[0], 300, 1e-6);
  close("circle centroid y", centroid(c)[1], 200, 1e-6);
  close("circle equivalent diameter", equivalentDiameter(polygonArea(c)), 200, 0.1);

  // Square of side 10, rotated 30°
  const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]].map((p) => rot(p, Math.PI / 6));
  close("square area", polygonArea(sq), 100, 1e-9);
  close("square perimeter", perimeter(sq), 40, 1e-9);
  close("square circularity", circularity(100, 40), Math.PI / 4, 1e-12);
  close("square Feret max (diagonal)", feret(sq).max, 10 * Math.SQRT2, 1e-9);
  close("square Feret min (side)", feret(sq).min, 10, 1e-9);
  const cs = centroid(sq), want = rot([5, 5], Math.PI / 6);
  close("square centroid", Math.hypot(cs[0] - want[0], cs[1] - want[1]), 0, 1e-9);
  close("hull of square + inner point", convexHull([...sq, rot([5, 5], Math.PI / 6)]).length, 4, 0);
  close("clockwise square area", polygonArea([...sq].reverse()), 100, 1e-9);

  // Ellipse a = 120, b = 50, rotated 40°
  const e = ellipse(0, 0, 120, 50, 2000, (40 * Math.PI) / 180);
  close("ellipse area", polygonArea(e), Math.PI * 120 * 50, Math.PI * 6000 * 1e-4);
  close("ellipse perimeter", perimeter(e), ellipsePerimeter(120, 50), 0.05);
  close("ellipse Feret max", feret(e).max, 240, 0.01);
  close("ellipse Feret min", feret(e).min, 100, 0.01);
  close("ellipse circularity", circularity(polygonArea(e), perimeter(e)), (4 * Math.PI * Math.PI * 6000) / ellipsePerimeter(120, 50) ** 2, 1e-3);

  // L shape: hull ≠ polygon (concave)
  const L = [[0, 0], [20, 0], [20, 10], [10, 10], [10, 20], [0, 20]];
  close("L area", polygonArea(L), 300, 1e-9);
  close("L perimeter", perimeter(L), 80, 1e-9);
  close("L Feret max", feret(L).max, Math.hypot(20, 20), 1e-9);
  close("L centroid x", centroid(L)[0], 25 / 3, 1e-9);

  // measure(): incomplete plate, circle of r = 100 px in a plate of r = 400 px, 90 mm -> 90/800 mm/px
  const settings = { plateDiameterMm: 90, manualPxPerMm: null };
  const k = 90 / 800;
  const g = circle(560, 500, 100);
  const img = { scale: 1, result: { klass: "incomplete", plate: { cx: 500, cy: 500, r: 400 }, contour: g, areaPx: polygonArea(g) } };
  const m = measure(img, settings);
  close("measure area mm²", m.areaMm2, Math.PI * (100 * k) ** 2, 0.05);
  close("measure equivalent diameter mm", m.eqDiameterMm, 200 * k, 0.01);
  close("measure Feret max mm", m.feretMaxMm, 200 * k, 0.01);
  close("measure Feret min mm", m.feretMinMm, 200 * k, 0.01);
  close("measure perimeter mm", m.perimeterMm, 2 * Math.PI * 100 * k, 0.01);
  close("measure circularity", m.circularity, 1, 1e-3);
  close("measure coverage %", m.coveragePct, (100 * 1e4) / (400 * 400), 0.01);
  close("measure centroid offset mm", m.centroidOffsetMm, 60 * k, 1e-6);

  // measure(): complete plate -> plate circle
  const mc = measure({ scale: 1, result: { klass: "complete", plate: { cx: 500, cy: 500, r: 400 }, contour: [], areaPx: Math.PI * 16e4 } }, settings);
  close("complete area", mc.areaMm2, Math.PI * 45 * 45, 1e-9);
  close("complete equivalent diameter", mc.eqDiameterMm, 90, 1e-9);
  close("complete perimeter", mc.perimeterMm, Math.PI * 90, 1e-9);
  close("complete coverage", mc.coveragePct, 100, 0);
  close("complete circularity", mc.circularity, 1, 0);

  // No scale: shape-only values are still given
  const ns = measure({ scale: 1, result: { klass: "incomplete", plate: null, contour: sq, areaPx: 100 } }, settings);
  results.push({ name: "no scale -> null mm values", ok: ns.areaMm2 == null && ns.perimeterMm == null && ns.feretMaxMm == null, got: ns.areaMm2, want: null });
  close("no scale -> circularity still computed", ns.circularity, Math.PI / 4, 1e-9);
  results.push({ name: "no result -> null", ok: measure({ result: null }, settings) === null, got: null, want: null });

  // ------------------------------------------------- a plate where nothing grew
  {
    const st = { plateDiameterMm: 90, manualPxPerMm: 0 };
    const empty = { scale: 1, result: { klass: "none", plate: { cx: 0, cy: 0, r: 500 }, contour: [], areaPx: 0 } };
    const m = measure(empty, st);
    results.push({ name: "no growth -> area 0, not null", ok: m.areaMm2 === 0, got: m.areaMm2, want: 0 });
    results.push({ name: "no growth -> diameter 0", ok: m.eqDiameterMm === 0 && m.feretMaxMm === 0 && m.perimeterMm === 0,
      got: [m.eqDiameterMm, m.feretMaxMm, m.perimeterMm].join(","), want: "0,0,0" });
    results.push({ name: "no growth -> 0 % of the plate covered", ok: m.coveragePct === 0, got: m.coveragePct, want: 0 });
    results.push({ name: "no growth -> no shape", ok: m.circularity === null, got: m.circularity, want: null });
    // Without a scale the area is still 0: a zero needs no millimetres.
    const noScale = measure({ scale: 1, result: { klass: "none", plate: null, contour: [], areaPx: 0 } }, st);
    results.push({ name: "no growth and no scale -> still 0", ok: noScale.areaMm2 === 0, got: noScale.areaMm2, want: 0 });
  }

  // ------------------------------------------------- where the scale comes from
  {
    const st = { plateDiameterMm: 90, manualPxPerMm: 0 };
    const withPlate = { scale: 1, result: { klass: "incomplete", plate: { cx: 0, cy: 0, r: 500 }, contour: sq, areaPx: 100 } };
    const withFile = { ...withPlate, source: { format: "1sc", mmPerPx: 0.1 } };
    close("scale from the plate circle", mmPerPx(withPlate, st), 90 / 1000, 1e-12);
    results.push({ name: "the file scale is ignored unless asked for", ok: mmPerPx(withFile, st) === 90 / 1000, got: mmPerPx(withFile, st), want: 90 / 1000 });
    close("the file scale is used when asked for", mmPerPx(withFile, { ...st, useFileScale: true }), 0.1, 1e-12);
    close("a reduced copy scales the file value", fileMmPerPx({ ...withFile, scale: 0.5 }), 0.2, 1e-12);
    close("a manual scale still wins", mmPerPx(withFile, { ...st, useFileScale: true, manualPxPerMm: 20 }), 1 / 20, 1e-12);
    results.push({ name: "scale source: plate, file, manual", ok: scaleSource(withPlate, st) === "plate"
      && scaleSource(withFile, { ...st, useFileScale: true }) === "file" && scaleSource(withFile, { ...st, manualPxPerMm: 20 }) === "manual",
      got: [scaleSource(withPlate, st), scaleSource(withFile, { ...st, useFileScale: true }), scaleSource(withFile, { ...st, manualPxPerMm: 20 })].join(","), want: "plate,file,manual" });
    close("the two scales disagree by a known amount", scaleDisagreement(withFile, st), (0.1 - 0.09) / 0.09, 1e-9);
    results.push({ name: "no file scale -> no disagreement", ok: scaleDisagreement(withPlate, st) === null, got: scaleDisagreement(withPlate, st), want: null });
  }

  const failed = results.filter((r) => !r.ok);
  console.table(results);
  console.log(failed.length ? `measure.js: ${failed.length} of ${results.length} tests FAILED` : `measure.js: all ${results.length} tests passed`);
  return { passed: results.length - failed.length, failed: failed.length, results };
}
