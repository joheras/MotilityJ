// Unit tests of the chart toolkit (chart.js): scales, ticks, axis domains, error bars, box plots, option
// normalisation, ordering, CSV and SVG serialisation. Run them on js/chart.test.html.
import {
  boxStats, csvText, errorRange, linearScale, logCeil, logFloor, logScale, logTicks, moveKey, niceMax, niceTicks,
  normalizeChartOpts, orderKeys, quantile, sceneToSvg, spread, tickDecimals, yDomain,
} from "./chart.js";

export function runTests() {
  const results = [];
  const push = (name, ok, got, want) => results.push({ name, ok, got: JSON.stringify(got), want: JSON.stringify(want) });
  const eq = (name, got, want) => push(name, JSON.stringify(got) === JSON.stringify(want), got, want);
  const close = (name, got, want, tol = 1e-9) => push(name, got != null && Math.abs(got - want) <= tol, got, want);

  // scales
  const x = linearScale(0, 10, 100, 200);
  close("linear maps the ends", x(10), 200);
  close("linear maps the middle", x(5), 150);
  close("linear inverts", x.invert(175), 7.5);
  const y = linearScale(0, 50, 300, 0); // y axis: up is smaller
  close("linear reversed range", y(25), 150);
  const lg = logScale(1, 1000, 0, 300);
  close("log maps a decade to a third", lg(10), 100);
  close("log inverts", lg.invert(200), 100, 1e-9);
  close("log puts values ≤ 0 at the low end", lg(-5), 0);

  // ticks
  eq("nice ticks 0–10", niceTicks(0, 10, 5), [0, 2, 4, 6, 8, 10]);
  eq("nice ticks 0–47 (steps 1-2-5)", niceTicks(0, 47, 5), [0, 10, 20, 30, 40]);
  eq("nice ticks with 2.5 steps", niceTicks(0, 12, 5, [1, 2, 2.5, 5, 10]), [0, 2.5, 5, 7.5, 10]);
  eq("nice ticks never give -0", niceTicks(-1, 1, 4).map((v) => Object.is(v, -0)).some(Boolean), false);
  eq("degenerate range gives one tick", niceTicks(3, 3), [3]);
  close("niceMax 7.3 -> 8", niceMax(7.3), 8);
  close("niceMax 0.042 -> 0.05", niceMax(0.042), 0.05, 1e-12);
  close("logFloor 37 -> 20", logFloor(37), 20);
  close("logCeil 37 -> 50", logCeil(37), 50);
  eq("log ticks over 3 decades", logTicks(1, 1000), [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000]);
  eq("log ticks over 6 decades: powers only", logTicks(1, 1e6), [1, 10, 100, 1000, 10000, 100000, 1000000]);
  eq("tick decimals", [tickDecimals([0, 5, 10]), tickDecimals([0, 2.5, 5]), tickDecimals([0.05, 0.1])], [0, 1, 2]);

  // axis domain
  const d = yDomain([3, 7, 42]);
  push("auto domain starts at zero", d.lo === 0, d.lo, 0);
  push("auto domain covers the max with padding", d.hi >= 42 * 1.12 - 1e-9, d.hi, ">= 47.04");
  const m = yDomain([3, 7, 42], { mode: "manual", min: 10, max: 30 });
  eq("manual domain", [m.lo, m.hi], [10, 30]);
  const l = yDomain([3, 7, 420], { log: true });
  push("log domain is positive and covers the data", l.lo > 0 && l.lo <= 3 && l.hi >= 420, [l.lo, l.hi], "lo ≤ 3, hi ≥ 420");
  const nz = yDomain([50, 55, 60], { zero: false });
  push("domain without zero hugs the data", nz.lo > 0 && nz.lo <= 50, nz.lo, "0 < lo ≤ 50");

  // statistics
  const row = { mean: 10, sd: 2, sem: 1, ciLow: 7, ciHigh: 13 };
  eq("error bars SD", errorRange(row, "sd"), [8, 12]);
  eq("error bars SEM", errorRange(row, "sem"), [9, 11]);
  eq("error bars 95% CI", errorRange(row, "ci"), [7, 13]);
  eq("no error bars", errorRange(row, "none"), null);
  eq("no SD -> no bar", errorRange({ mean: 3, sd: null }, "sd"), null);
  close("quantile type 7 (numpy)", quantile([1, 2, 3, 4], 0.25), 1.75);
  const b = boxStats([1, 2, 3, 4, 5, 6, 7, 8, 100]);
  eq("box plot quartiles", [b.q1, b.median, b.q3], [3, 5, 7]);
  eq("box plot whiskers and outlier", [b.lo, b.hi, b.outliers], [1, 8, [100]]);
  eq("dot spread", [spread(0, 3, 10), spread(1, 3, 10), spread(2, 3, 10), spread(0, 1, 10)], [-5, 0, 5, 0]);

  // options
  const o = normalizeChartOpts("compare", { type: "nonsense", errors: "sem", fontSize: 999, colors: { a: "#ff0000", b: "red" }, unknown: 1 });
  eq("unknown chart type -> default", o.type, "bars");
  eq("valid enum kept", o.errors, "sem");
  eq("out-of-range number clamped", o.fontSize, 32);
  eq("only #rrggbb colours kept", o.colors, { a: "#ff0000" });
  eq("unknown keys dropped", "unknown" in o, false);
  eq("missing record -> defaults", normalizeChartOpts("kinetics", null).type, "both");
  eq("order keys", orderKeys(["a", "b", "c"], ["c", "x"]), ["c", "a", "b"]);
  eq("move key down", moveKey(["a", "b", "c"], [], "a", 1), ["b", "a", "c"]);
  eq("move key past the end is a no-op", moveKey(["a", "b"], [], "b", 1), ["a", "b"]);

  // files
  eq("CSV quoting", csvText([["a", "b,c"], [1.5, 'say "hi"']]).trim().split(/\r?\n/), ["a,\"b,c\"", "1.5,\"say \"\"hi\"\"\""]);
  const svg = sceneToSvg({ width: 200, height: 100, font: "sans", fontSize: 12, items: [
    { tag: "rect", a: { x: 10, y: 10, width: 50, height: 40 }, cls: "cmp-bar" },
    { tag: "text", a: { x: 5, y: 95 }, text: "A < B & C" },
  ] });
  push("SVG is standalone", /^<\?xml|^<svg/.test(svg.trim()) && svg.includes('xmlns="http://www.w3.org/2000/svg"'), svg.slice(0, 60), "<svg xmlns=…");
  push("SVG escapes text", svg.includes("A &lt; B &amp; C"), svg.match(/>A[^<]*</)?.[0], "A &lt; B &amp; C");
  push("SVG has explicit colours (no CSS variables)", !svg.includes("var(--"), svg.includes("var(--"), false);
  try { new DOMParser().parseFromString(svg, "image/svg+xml").querySelector("parsererror") ? push("SVG parses", false, "parsererror", "ok") : push("SVG parses", true, "ok", "ok"); }
  catch { /* no DOMParser outside a browser */ }

  const failed = results.filter((r) => !r.ok).length;
  return { passed: results.length - failed, failed, results };
}
