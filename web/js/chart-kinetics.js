// Scene of a kinetics chart of a time series (area or equivalent radius vs time), built with the shared toolkit
// (chart.js): frames as points coloured by time (hollow squares for complete frames) joined by a line, linear fit
// over the fit window, lag / coverage markers and the plate-size line. Also the plotted values as CSV rows.
import { FONTS, kineticsDecimals, legendBlock, legendItems, legendOrigin, linearScale, logScale, marker, niceMax, niceTicks,
  sequentialColor, textWidth, yDomain } from "./chart.js";
import { fmtNumber } from "./dom.js";
import { t } from "./i18n.js";
import { rampColor } from "./series.js";

/** Data series of a kinetics chart (keys of the order / hidden / colour options). */
export const KINETICS_SERIES = ["points", "line", "fit", "window", "ceiling", "lag", "coverage"];

/**
 * input: { frames: [{ t, image, klass, ... }], y: frame -> value, yMax (plate value), fit: { slope, intercept } | null,
 *          window: [t0, t1] | null, markers: [{ key: "lag" | "coverage", x, label }], ceiling, title, yName }
 */
export function kineticsScene(input, opts, { inSvgTitle = false } = {}) {
  const { frames, y, yMax, fit, window, markers, ceiling, title = "" } = input;
  const fs = opts.fontSize, k = fs / 12, fam = FONTS[opts.font];
  const fsStyle = () => (fs === 12 ? undefined : { "font-size": `${fs}px` });
  const hidden = new Set(opts.hidden);
  const showPoints = opts.type !== "lines" && !hidden.has("points");
  const showLine = opts.type !== "points" && !hidden.has("line");
  const showFit = opts.fit && !hidden.has("fit");
  const showWindow = opts.window && !hidden.has("window");
  const showCeiling = opts.ceiling && !hidden.has("ceiling");
  const custom = (key, i) => opts.colors[key] || (opts.palette === "theme" ? null : sequentialColor(opts.palette, i, KINETICS_SERIES.length));
  const pointColor = opts.colorByTime ? null : opts.colors.points || (opts.palette === "theme" ? "#0f766e" : sequentialColor(opts.palette, 0, KINETICS_SERIES.length));
  const lineColor = custom("line", 1), fitColor = custom("fit", 2), ceilColor = opts.colors.ceiling || null;
  const markColor = (key) => opts.colors[key] || null;
  const shape = opts.markers.points || opts.marker;

  const yLabel = opts.yLabel ?? "";
  const xLabel = opts.xLabel ?? t("timeH");
  const titleText = inSvgTitle ? (opts.title ?? title ?? "") : "";
  const titleBand = titleText ? Math.round(fs * 1.6 + 6) : 0;

  const xs = frames.map((f) => f.t), ys = frames.map(y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (!(x1 > x0)) { x0 -= 1; x1 += 1; }
  const log = opts.log;
  let dom;
  if (!log && opts.yMode === "auto" && opts.zero) {
    const yHi = niceMax(Math.max(yMax * 0.05, ...ys) * 1.05);
    dom = { lo: 0, hi: yHi, ticks: niceTicks(0, yHi, opts.yTicks) };
  } else {
    dom = yDomain(ys,
      { log, mode: opts.yMode, min: opts.yMin, max: opts.yMax, zero: opts.zero, pad: 1.05, n: opts.yTicks, nice: opts.zero ? niceMax : null });
  }
  const dec = opts.decimals;
  const tickText = (v) => (log ? fmtNumber(v, dec ?? (v >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(v))))) : fmtNumber(v, dec ?? kineticsDecimals(v)));
  const tickW = Math.max(0, ...dom.ticks.map((v) => textWidth(tickText(v), fs, fam)));

  const legendOn = opts.legend !== "none";
  const legendEntries = [];
  if (legendOn) {
    if (showPoints) legendEntries.push({ label: t("chFrames"), color: pointColor || rampColor(0.6), marker: shape, kind: "dot" });
    if (showLine) legendEntries.push({ label: t("chLine"), color: lineColor, kind: "line", cls: lineColor ? null : "series-line" });
    if (showFit && fit && window) legendEntries.push({ label: t("chFitLine"), color: fitColor, kind: "line", cls: fitColor ? null : "fit-line", dash: "7 4" });
    if (showCeiling) legendEntries.push({ label: t("plateSize"), color: ceilColor, kind: "line", cls: ceilColor ? null : "ceiling", dash: "3 3" });
    for (const mk of markers) if (!hidden.has(mk.key) && opts.markersOn) legendEntries.push({ label: mk.label, color: markColor(mk.key), kind: "line", cls: markColor(mk.key) ? null : "marker", dash: "2 3" });
  }
  const m = { l: Math.max(56 * k, Math.ceil(tickW + 6 + (yLabel ? 14 * k + 0.3 * fs + 4 : 4))), r: 14, t: 14 * k + titleBand, b: 40 * k };
  let W = opts.width || 520;
  let legend = legendOn && legendEntries.length ? legendBlock(legendEntries, { fontSize: fs, family: fam, horizontal: opts.legend === "bottom", maxWidth: W }) : null;
  const extraR = legend && opts.legend === "right" ? legend.w + 10 : 0;
  if (extraR && !opts.width) W += extraR;
  const ratio = { "4:3": 3 / 4, "3:2": 2 / 3, "16:9": 9 / 16, "1:1": 1 }[opts.aspect];
  let H = ratio ? Math.round(W * ratio) : opts.height || Math.round(300 * k + titleBand);
  const extraB = legend && opts.legend === "bottom" ? legend.h + 6 : 0;
  if (extraB && !opts.height && !ratio) H += extraB;
  const plotR = W - m.r - extraR, plotB = H - m.b - extraB;

  const X = linearScale(x0, x1, m.l, plotR);
  const Y = log ? logScale(dom.lo, dom.hi, plotB, m.t) : linearScale(dom.lo, dom.hi, plotB, m.t);
  const g = [], plot = []; // plot: data marks, clipped to the plot area
  for (const v of dom.ticks) {
    g.push({ tag: "line", a: { x1: m.l, x2: plotR, y1: Y(v), y2: Y(v) }, cls: "grid" });
    g.push({ tag: "text", a: { x: m.l - 6, y: Y(v) + 4 * k, "text-anchor": "end" }, cls: "tick", style: fsStyle(), text: tickText(v) });
  }
  for (const v of niceTicks(x0, x1, 6)) g.push({ tag: "text", a: { x: X(v), y: plotB + 16 * k, "text-anchor": "middle" }, cls: "tick", style: fsStyle(), text: fmtNumber(v, kineticsDecimals(v)) });
  if (window && showWindow) {
    g.unshift({ tag: "rect", a: { x: X(Math.max(x0, window[0])), y: m.t, width: Math.max(0, X(Math.min(x1, window[1])) - X(Math.max(x0, window[0]))), height: plotB - m.t },
      cls: "fit-window", style: opts.colors.window ? { fill: opts.colors.window } : undefined });
  }
  if (showCeiling && ceiling <= dom.hi && ceiling >= dom.lo) g.push({ tag: "line", a: { x1: m.l, x2: plotR, y1: Y(ceiling), y2: Y(ceiling) }, cls: "ceiling", style: ceilColor ? { stroke: ceilColor } : undefined });
  if (opts.markersOn) {
    for (const mk of markers) {
      if (hidden.has(mk.key) || mk.x < x0 || mk.x > x1) continue;
      g.push({ tag: "line", a: { x1: X(mk.x), x2: X(mk.x), y1: m.t, y2: plotB }, cls: "marker", style: markColor(mk.key) ? { stroke: markColor(mk.key) } : undefined, tip: `${mk.label}: ${fmtNumber(mk.x, 2)} h` });
    }
  }
  if (showLine) plot.push({ tag: "polyline", a: { points: frames.map((f) => `${X(f.t)},${Y(y(f))}`).join(" ") }, cls: "series-line", style: lineColor ? { stroke: lineColor, "stroke-opacity": 1 } : undefined });
  if (fit && window && showFit) {
    const a = Math.max(x0, window[0]), b = Math.min(x1, window[1]);
    plot.push({ tag: "line", a: { x1: X(a), y1: Y(fit.intercept + fit.slope * a), x2: X(b), y2: Y(fit.intercept + fit.slope * b) }, cls: "fit-line", style: fitColor ? { stroke: fitColor } : undefined });
  }
  g.push({ tag: "g", clip: { x: m.l, y: m.t - 8, w: plotR - m.l + 8, h: plotB - m.t + 8 }, children: plot });
  const span = x1 - x0;
  if (showPoints) {
    const dots = [];
    frames.forEach((f) => {
      const c = pointColor || rampColor((f.t - x0) / span), cx = X(f.t), cy = Y(y(f));
      const tip = `${f.image.name}: ${fmtNumber(f.t, 2)} h, ${fmtNumber(y(f), 2)}`;
      const complete = f.klass === "complete";
      const sh = complete && shape === "circle" ? "square" : shape;
      dots.push(marker(sh, cx, cy, 5, { cls: complete ? "kin-dot complete" : "kin-dot", style: complete ? { stroke: c } : { fill: c }, tip }));
    });
    // Points outside the y range (manual range, log scale) are clipped too; with the default range all are inside.
    if (opts.yMode === "manual" || log || !opts.zero) g.push({ tag: "g", clip: { x: m.l - 6, y: m.t - 8, w: plotR - m.l + 14, h: plotB - m.t + 14 }, children: dots });
    else g.push(...dots);
  }
  g.push({ tag: "line", a: { x1: m.l, x2: m.l, y1: m.t, y2: plotB }, cls: "axis" }, { tag: "line", a: { x1: m.l, x2: plotR, y1: plotB, y2: plotB }, cls: "axis" });
  if (xLabel) g.push({ tag: "text", a: { x: (m.l + plotR) / 2, y: plotB + 34 * k, "text-anchor": "middle" }, cls: "axis-label", style: fsStyle(), text: xLabel });
  if (yLabel) {
    const ly = (m.t + plotB) / 2, lx = 14 * k;
    g.push({ tag: "text", a: { x: lx, y: ly, "text-anchor": "middle", transform: `rotate(-90 ${lx} ${ly})` }, cls: "axis-label", style: fsStyle(), text: yLabel });
  }
  if (titleText) g.push({ tag: "text", a: { x: W / 2, y: fs * 1.3 + 2, "text-anchor": "middle" }, cls: "chart-title", style: { "font-size": `${fs + 2 * k}px` }, text: titleText });
  if (legend) {
    if (opts.legend === "bottom") legend = legendBlock(legendEntries, { fontSize: fs, family: fam, horizontal: true, maxWidth: W });
    const o = legendOrigin(opts.legend, legend, { x: m.l, y: m.t, w: plotR - m.l, h: plotB - m.t }, { width: W, height: H });
    g.push(...legendItems(legend, o.x, o.y, { fontSize: fs, boxed: opts.legend !== "right" && opts.legend !== "bottom" }));
  }
  return { width: W, height: H, font: opts.font, fontSize: fs, items: g, title: titleText || title };
}

/** The plotted values as CSV rows: one per frame, with the fitted value inside the fit window. */
export function kineticsCsvRows(input, { yName }) {
  const { frames, y, fit, window } = input;
  const out = [["time_h", "file", yName, "class", "in_fit_window", "fitted"]];
  for (const f of frames) {
    const inWin = window ? f.t >= window[0] - 1e-9 && f.t <= window[1] + 1e-9 : false;
    out.push([f.t, f.image.name, y(f), f.klass, inWin ? "yes" : "no", inWin && fit ? fit.intercept + fit.slope * f.t : ""]);
  }
  return out;
}
