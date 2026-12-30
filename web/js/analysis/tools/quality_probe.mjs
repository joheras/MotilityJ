// Step 2 of the outline-quality calibration (see ../quality.md): runs the pipeline of core.js on every image
// dumped by quality_dump.py and writes, for each one, the result and the candidate measures of outlineDoubt()
// and of a few alternatives that were tried. Node only, no dependencies.
//
//   node web/js/analysis/tools/quality_probe.mjs [DIR] [part] [parts]
//
// DIR defaults to /tmp/motilityj-quality. part/parts split the work over several processes:
//   for i in 0 1 2 3 4 5 6 7; do node .../quality_probe.mjs /tmp/motilityj-quality $i 8 & done; wait
import fs from "node:fs";
import * as C from "../core.js";

const DIR = process.argv[2] || "/tmp/motilityj-quality";
const part = Number(process.argv[3] || 0), parts = Number(process.argv[4] || 1);
const models = JSON.parse(fs.readFileSync(new URL("../models.json", import.meta.url), "utf8"));
const meta = JSON.parse(fs.readFileSync(`${DIR}/meta.json`, "utf8"));

const R = C.R, DD = C.DD;
const DISC = DD.map((d) => (d < 0.92 ? 1 : 0));
const CEN = DD.map((d) => (d < 0.05 ? 1 : 0));

// Every candidate measure, not only the two that outlineDoubt() keeps, so the comparison can be redone.
function candidates(prob, mask) {
  const n = R * R;
  let nd = 0, amb = 0, amb2 = 0, cov = 0, pin = 0, nin = 0, pout = 0, nout = 0, cen = 0, ncen = 0;
  for (let i = 0; i < n; i++) {
    if (CEN[i]) { cen += prob[i]; ncen++; }
    if (!DISC[i]) continue;
    nd++;
    if (prob[i] > 0.3 && prob[i] < 0.7) amb++;
    if (prob[i] > 0.15 && prob[i] < 0.85) amb2++;
    if (mask[i]) { cov++; pin += prob[i]; nin++; } else { pout += prob[i]; nout++; }
  }
  let bn = 0, soft = 0, rim = 0;
  for (let y = 1; y < R - 1; y++) for (let x = 1; x < R - 1; x++) {
    const i = y * R + x;
    if (!mask[i] || (mask[i - 1] && mask[i + 1] && mask[i - R] && mask[i + R])) continue;
    bn++;
    soft += 1 - 2 * Math.abs(prob[i] - 0.5);
    if (DD[i] > 0.9) rim++;
  }
  let thr = 0;
  for (let i = 0; i < n; i++) if (DISC[i] && prob[i] > 0.5) thr++;
  let rc = 0, rt = 0;
  for (let i = 0; i < n; i++) if (DD[i] > 0.85 && DD[i] < 0.92) { rt++; rc += mask[i]; }
  return {
    coverage: cov / Math.max(nd, 1),
    ambiguous: amb / Math.max(nd, 1),
    ambiguous2: amb2 / Math.max(nd, 1),
    edgeSoft: bn ? soft / bn : 1,
    pIn: nin ? pin / nin : 0,
    pOut: nout ? pout / nout : 0,          // = outlineDoubt().outsideP
    rimBoundary: bn ? rim / bn : 0,
    rimRing: rt ? rc / rt : 0,
    satellites: (thr - cov) / Math.max(cov, 1),
    roughness: cov > 0 ? bn / (2 * Math.sqrt(Math.PI * cov)) : 0,
    centreP: ncen ? cen / ncen : 0,
  };
}

const out = [];
for (let idx = 0; idx < meta.length; idx++) {
  if (idx % parts !== part) continue;
  const m = meta[idx];
  const buf = fs.readFileSync(`${DIR}/raw/${m.file}`);
  const gray = new Float32Array(buf.buffer, buf.byteOffset, m.w * m.h);
  const sc = C.WORK / Math.max(m.w, m.h);
  const w = Math.round(m.w * sc), h = Math.round(m.h * sc);
  const g = C.resizeArea(gray, m.w, m.h, w, h);
  const pw = C.findPlate(g, w, h);
  const c = C.cropPlate(g, w, h, pw);
  const st = C.plateStats(c);
  const prob = C.mlpProb(C.pixelFeatures(c, st), models.seg);
  const mask = C.selectGrowth(prob, models.seg.threshold ?? 0.5);
  const pComplete = C.classify(C.plateFeatures(c, st, prob, mask), models.cls);
  const k = (2 * pw.r) / R, sx = m.w / w, sy = m.h / h;
  const toInput = ([u, v]) => [((u - R / 2) * k + pw.cx + 0.5) * sx - 0.5, ((v - R / 2) * k + pw.cy + 0.5) * sy - 0.5];
  const plateR = pw.r * (sx + sy) / 2;
  const klass = pComplete >= 0.5 ? "complete" : "incomplete";
  const contour = C.traceContour(mask, R, R).map(toInput);
  out.push({
    ...m, klass, plateR,
    confidence: klass === "complete" ? pComplete : 1 - pComplete,
    areaPx: klass === "complete" ? Math.PI * plateR * plateR : C.polygonArea(contour),
    ...candidates(prob, mask),
  });
}
fs.writeFileSync(`${DIR}/probe.${part}.json`, JSON.stringify(out));
console.log(out.length, "images ->", `${DIR}/probe.${part}.json`);
