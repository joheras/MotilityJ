// Unit tests of compare.js (replicates, excluded plates, time series, paired test, missing p-values) and of
// the kinetics of series.js (fit window after the lag, slope interval). Run them on js/compare.test.html, or
// from the console of the app: (await import("./js/compare.test.js")).runTests()
import { buildComparison, comparisonRows } from "./compare.js";
import { computeKinetics, linearFit } from "./series.js";
import { pairedT, welch } from "./stats.js";

const SETTINGS = { plateDiameterMm: 90, manualPxPerMm: 0 };
let nextId = 0;

/** An analysed plate of equivalent diameter `d` mm (complete: the zone reached the rim). */
function plate({ d = 20, role = null, condition = null, bioRep = null, strain = "PAO1", complete = false,
  excluded = null, seriesId = null, timeH = null, pending = false } = {}) {
  const id = `i${++nextId}`;
  const r = 500; // plate radius in px -> 0.09 mm/px with a 90 mm plate
  const areaPx = Math.PI * (d / 2 / 0.09) ** 2;
  return {
    id, name: `${id}.jpg`, experimentId: "e", added: nextId, notes: "", width: 1000, height: 1000,
    seriesId, timeH,
    meta: { strain, condition, bioRep, role, excluded },
    result: pending ? null : { klass: complete ? "complete" : "incomplete", plate: { cx: 500, cy: 500, r },
      contour: [[0, 0]], areaPx: complete ? Math.PI * r * r : areaPx, confidence: 0.99, edited: false },
  };
}

const EXP = { id: "e", name: "Exp", meta: {}, compare: { groupBy: ["strain"] } };
const expWith = (over) => ({ ...EXP, compare: { ...EXP.compare, ...over } });
const rowOf = (cmp, condition) => cmp.rows.find((r) => r.condition === condition);
const codes = (cmp) => cmp.warnings.map((w) => w.code);

export function runTests() {
  const results = [];
  const eq = (name, got, want) => results.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });
  const close = (name, got, want, tol = 1e-6) => results.push({ name, ok: got != null && Math.abs(got - want) <= tol, got, want });
  const ok = (name, got) => results.push({ name, ok: !!got, got: String(got), want: "true" });

  // ------------------------------------------------- biological replicates
  {
    // Four treated and four control plates, none of them saying which biological replicate it is.
    const imgs = [
      ...[60, 40, 25, 75].map((d) => plate({ d, condition: "drug" })),
      ...[50, 31, 16, 64].map((d) => plate({ d, role: "untreated" })),
    ];
    const cmp = buildComparison(imgs, EXP, SETTINGS);
    const r = rowOf(cmp, "drug");
    eq("no biological replicate: each plate counts as one", [r.n, r.nPlates], [4, 4]);
    ok("no biological replicate is warned about", codes(cmp).includes("bioNone"));

    // The same plates, now paired by day: the unpaired test sees noise, the paired one sees the difference.
    const reps = ["1", "2", "3", "4"];
    const paired = [
      ...[60, 40, 25, 75].map((d, i) => plate({ d, condition: "drug", bioRep: reps[i] })),
      ...[50, 31, 16, 64].map((d, i) => plate({ d, role: "untreated", bioRep: reps[i] })),
    ];
    const un = rowOf(buildComparison(paired, expWith({ test: "unpaired" }), SETTINGS), "drug");
    const pa = rowOf(buildComparison(paired, expWith({ test: "paired" }), SETTINGS), "drug");
    ok("unpaired test finds nothing here", un.p > 0.4);
    ok("paired test finds the difference", pa.p < 0.01);
    eq("the paired test says how many pairs it used", [pa.test, pa.nPairs], ["paired", 4]);
    ok("no warning about replicates when they are filled in", !codes(buildComparison(paired, EXP, SETTINGS)).includes("bioNone"));

    // Technical replicates of the same culture are averaged first, so n stays at the number of cultures.
    const tech = [
      ...[60, 62, 40, 42, 25, 27].map((d, i) => plate({ d, condition: "drug", bioRep: String(1 + (i >> 1)) })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: String(1 + i) })),
    ];
    const tr = rowOf(buildComparison(tech, EXP, SETTINGS), "drug");
    eq("technical replicates are averaged", [tr.n, tr.nPlates, tr.techAveraged], [3, 6, true]);
    close("averaged value of a culture", tr.values[0], 61);
  }

  // ------------------------------------------------------- paired, unmatched
  {
    const imgs = [
      ...[60, 40, 25].map((d, i) => plate({ d, condition: "drug", bioRep: `t${i}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `c${i}` })),
    ];
    const r = rowOf(buildComparison(imgs, expWith({ test: "paired" }), SETTINGS), "drug");
    eq("paired without shared replicates: no p and a reason", [r.p, r.noTest], [null, "fewPairs"]);
    ok("the missing p-value is warned about", codes(buildComparison(imgs, expWith({ test: "paired" }), SETTINGS)).includes("noTest"));
  }

  // --------------------------------------------------------- excluded plates
  {
    const bad = plate({ d: 5, condition: "drug", bioRep: "1", excluded: "contaminated" });
    const imgs = [
      bad,
      ...[60, 40, 25].map((d, i) => plate({ d, condition: "drug", bioRep: `${i + 2}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 2}` })),
    ];
    const cmp = buildComparison(imgs, EXP, SETTINGS);
    const r = rowOf(cmp, "drug");
    eq("an excluded plate is left out", [r.n, r.nPlates], [3, 3]);
    ok("excluded plates are reported", codes(cmp).includes("excluded"));
    close("the mean ignores the excluded plate", r.mean, (60 + 40 + 25) / 3, 1e-9);
    ok("an excluded plate is not counted as pending", buildComparison([plate({ excluded: "x", pending: true })], EXP, SETTINGS).nPending === 0);
  }

  // ------------------------------------------------------------ time series
  {
    const frames = [10, 20, 30, 45].map((d, i) => plate({ d, condition: "drug", bioRep: "1", seriesId: "s1", timeH: i * 6 }));
    const imgs = [...frames,
      ...[44, 46].map((d, i) => plate({ d, condition: "drug", bioRep: `${i + 2}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    const cmp = buildComparison(imgs, EXP, SETTINGS);
    const r = rowOf(cmp, "drug");
    eq("only the last frame of a series counts", [r.n, r.nPlates], [3, 3]);
    close("the value used is the last frame", r.values[0], 45, 1e-9);
    ok("time series are reported", codes(cmp).includes("series"));
  }

  // ------------------------------------------------ no p-value, with a reason
  {
    const allComplete = [
      ...[1, 2, 3].map((i) => plate({ condition: "drug", bioRep: `${i}`, complete: true })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    const cmp = buildComparison(allComplete, EXP, SETTINGS);
    const r = rowOf(cmp, "drug");
    eq("a condition of complete plates is a lower bound", r.censored, true);
    ok("the lower bound is warned about", codes(cmp).includes("censored"));

    // Control complete as well: there is nothing left to compare.
    const bothComplete = [
      ...[1, 2, 3].map((i) => plate({ condition: "drug", bioRep: `${i}`, complete: true })),
      ...[1, 2, 3].map((i) => plate({ role: "untreated", bioRep: `${i}`, complete: true })),
    ];
    const b = rowOf(buildComparison(bothComplete, EXP, SETTINGS), "drug");
    eq("complete everywhere: no p and the reason is said", [b.p, b.noTest], [null, "allComplete"]);
    const few = [
      plate({ d: 40, condition: "drug", bioRep: "1" }),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    eq("one replicate: the reason is said", rowOf(buildComparison(few, EXP, SETTINGS), "drug").noTest, "fewReplicates");
  }

  // ------------------------------------------- plate circles of different sizes
  {
    const imgs = [
      ...[60, 40, 25].map((d, i) => plate({ d, condition: "drug", bioRep: `${i + 1}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    ok("same circle everywhere: no warning", !codes(buildComparison(imgs, EXP, SETTINGS)).includes("scaleSpread"));
    imgs[0].result.plate.r = 560; // 12 % bigger: the inner rim here, the outer one there
    const cmp = buildComparison(imgs, EXP, SETTINGS);
    ok("a plate circle out of step is warned about", codes(cmp).includes("scaleSpread"));
    const w = cmp.warnings.find((x) => x.code === "scaleSpread");
    ok("it says how much the area changes", w.areaSpread > 0.2, String(w.areaSpread));
  }

  // ------------------------------------------------------- mixed analyzers
  {
    const imgs = [
      ...[60, 40, 25].map((d, i) => plate({ d, condition: "drug", bioRep: `${i + 1}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    imgs.forEach((im, i) => { im.result.analyzer = i < 2 ? "builtin" : "deepmotility"; });
    const cmp = buildComparison(imgs, EXP, SETTINGS);
    ok("a mix of analyzers is warned about", codes(cmp).includes("mixedAnalyzer"));
    imgs.forEach((im) => { im.result.analyzer = "deepmotility"; });
    ok("one analyzer everywhere: no warning", !codes(buildComparison(imgs, EXP, SETTINGS)).includes("mixedAnalyzer"));
  }

  // -------------------------------------------------------------- the export
  {
    const imgs = [
      ...[60, 40, 25].map((d, i) => plate({ d, condition: "drug", bioRep: `${i + 1}` })),
      ...[50, 31, 16].map((d, i) => plate({ d, role: "untreated", bioRep: `${i + 1}` })),
    ];
    const cmp = buildComparison(imgs, expWith({ test: "paired" }), SETTINGS);
    const rows = comparisonRows(cmp, [{ key: "strain", col: "strain" }]);
    const col = (name) => rows[0].indexOf(name);
    ok("the export says which test was used", col("test") > 0 && col("no_test_reason") > 0);
    const drug = rows.find((r) => r[col("condition")] === "drug");
    eq("exported test and pairs", [drug[col("test")], drug[col("n_pairs")]], ["paired", 3]);
  }

  // ----------------------------------------------------------- the two tests
  close("Welch against a known value", welch([60, 40, 25, 75], [50, 31, 16, 64]).p, 0.5459, 1e-3);
  close("paired test against a known value", pairedT([60, 40, 25, 75], [50, 31, 16, 64]).p, 0.000264, 1e-5);
  eq("a single pair gives no test", pairedT([1], [2]), null);
  eq("identical pairs give no test", pairedT([3, 4], [3, 4]), null);

  // ------------------------------------------------------- kinetics of a series
  {
    // Radii 3, 3, 3, 3, 3, 7, 11, 15, 19 mm every 2 h: flat while it lags, then 2 mm/h.
    const frames = [3, 3, 3, 3, 3, 7, 11, 15, 19].map((r, i) =>
      plate({ d: 2 * r, seriesId: "s", timeH: 2 * i }));
    const k = computeKinetics(frames, SETTINGS);
    close("the lag is found", k.lagH, 8.16, 0.2);
    close("the fit starts at the lag", k.fit.t0, 8, 1e-9);
    close("the expansion rate ignores the lag", k.fit.radius.slope, 2, 1e-6);
    eq("the frames left out are counted", k.fit.lagFrames, 4);
    // Setting the window by hand still wins.
    const byHand = computeKinetics(frames, SETTINGS, { fitStartH: 0, fitEndH: 16 });
    close("a window set by hand is kept", byHand.fit.t0, 0, 1e-9);
    ok("including the lag lowers the rate", byHand.fit.radius.slope < 1.2);
    // Excluded frames do not enter the kinetics.
    const withBad = [...frames, plate({ d: 2, seriesId: "s", timeH: 9, excluded: "lid fogged" })];
    eq("an excluded frame is skipped", computeKinetics(withBad, SETTINGS).frames.length, frames.length);
  }

  // --------------------------------------------------------- slope interval
  {
    const f = linearFit([0, 1, 2, 3], [1, 3, 5, 7]);
    close("exact slope", f.slope, 2, 1e-12);
    close("no uncertainty on an exact line", f.se, 0, 1e-12);
    const noisy = linearFit([0, 1, 2, 3], [1, 3.2, 4.8, 7.1]);
    ok("a noisy line has a confidence interval", noisy.ciLow < noisy.slope && noisy.slope < noisy.ciHigh);
    eq("two points give no interval", linearFit([0, 1], [0, 2]).se, null);
  }

  return { passed: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).length, results };
}
