// Scene of the comparison-vs-control plot of one family (conditions compared with one control), built with the
// shared toolkit (chart.js) from compare.js rows and the chart options: bars + dots (default), dots + mean ± error,
// or box plot; SD / SEM / 95 % CI error bars; significance stars; plate-size line; legend. Also the plotted values
// as CSV rows ("Copy data").
import { boxStats, compareDecimals, errorRange, fitText, legendBlock, legendItems, legendOrigin, linearScale, logScale, marker,
  orderKeys, sequentialColor, spread, textWidth, withAlpha, yDomain, FONTS } from "./chart.js";
import { fmtNumber } from "./dom.js";
import { t } from "./i18n.js";

export const unitOf = (measure) => (measure === "areaMm2" ? "mm²" : "mm");
/** Stable key of a row across families (role + condition): options (order, colours) refer to it. */
export const rowKey = (r) => `${r.role}|${r.condition ?? ""}`;
export const rowLabel = (r) => r.condition ?? (r.role === "sample" ? t("noCondition") : t(`role_${r.role}`));

/** Rows of a family that have plates, control first. */
export const familyRows = (family) => [family.control, ...family.rows].filter((r) => r && r.nPlates);

/** Rows to draw, in the order of the options and without the hidden ones. */
export function visibleRows(rows, opts) {
  const byKey = new Map(rows.map((r) => [rowKey(r), r]));
  return orderKeys(rows.map(rowKey), opts.order).filter((k) => !opts.hidden.includes(k)).map((k) => byKey.get(k));
}

/**
 * The scene. opts: normalised chart options (chart.js CHART_DEFAULTS.compare). ctx: { measure, plateSize, title,
 * inSvgTitle } — the title is drawn inside the SVG only for exported files (on screen it is the figure caption).
 * Returns null when nothing is plotted.
 */
export function compareScene(family, opts, { measure, plateSize, title = "", inSvgTitle = false, colorIndex = null }) {
  const all = familyRows(family);
  const rows = visibleRows(all, opts);
  if (!rows.length) return null;
  const fs = opts.fontSize, k = fs / 12, fam = FONTS[opts.font];
  const fsStyle = (rel = 0) => (fs === 12 ? undefined : { "font-size": `${fs + rel * k}px` });
  const unit = unitOf(measure);
  const type = opts.type, errKind = type === "box" ? "none" : opts.errors;

  // Colours: the theme (CSS classes) unless a palette or a per-condition colour is chosen.
  const order = orderKeys(colorIndex || all.map(rowKey), opts.order);
  const colorOf = (r) => opts.colors[rowKey(r)] || (opts.palette === "theme" ? null : sequentialColor(opts.palette, Math.max(0, order.indexOf(rowKey(r))), order.length));
  const shapeOf = (r) => opts.markers[rowKey(r)] || opts.marker;

  // Layout: margins (default 56/16/24/48 at 12 px), 84 px per condition, 280 px high.
  const yLabel = opts.yLabel ?? t(`cmp_${measure}`);
  const xLabel = opts.xLabel ?? "";
  const titleText = inSvgTitle ? (opts.title ?? title ?? "") : "";
  const titleBand = titleText ? Math.round(fs * 1.6 + 6) : 0;
  const xLabelBand = xLabel ? Math.round(fs * 1.5 + 4) : 0;

  // y domain from what is drawn.
  const errs = rows.map((r) => errorRange(r, errKind));
  const boxes = rows.map((r) => (type === "box" ? boxStats(r.values) : null));
  const dataVals = rows.flatMap((r, i) => [
    ...r.values, ...(opts.techReps ? r.plates.map((p) => p.value) : []),
    type === "bars" ? (r.mean ?? 0) + (errKind === "sd" ? (r.sd ?? 0) : 0) : null,
    errs[i]?.[1], type === "bars" || type === "dots" ? r.mean : null, boxes[i]?.hi]);
  if (opts.plateLine && plateSize > 0) dataVals.push(plateSize);
  const log = opts.log && type !== "bars";
  const dom = yDomain(dataVals.filter((v) => v != null), { log, mode: opts.yMode, min: opts.yMin, max: opts.yMax, zero: type === "bars" || opts.zero,
    pad: 1.12, n: opts.yTicks, steps: [1, 2, 2.5, 5, 10] });
  const dec = opts.decimals;
  const tickText = (v) => (log ? fmtNumber(v, dec ?? (v >= 1 ? 0 : Math.min(6, Math.ceil(-Math.log10(v))))) : fmtNumber(v, dec ?? compareDecimals(v)));
  const tickW = Math.max(0, ...dom.ticks.map((v) => textWidth(tickText(v), fs, fam)));

  const m = { l: Math.max(56 * k, Math.ceil(tickW + 10 + (yLabel ? fs + 12 : 0))), r: 16, t: 24 * k + titleBand, b: 48 * k + xLabelBand };
  const legendOn = opts.legend !== "none";
  const legendEntries = legendOn ? rows.map((r) => {
    const c = colorOf(r);
    return { label: rowLabel(r), color: c, marker: shapeOf(r), kind: type === "bars" ? "bar" : "dot",
      cls: c ? null : type === "bars" ? (r.role !== "sample" ? "cmp-bar control" : "cmp-bar") : (r.role !== "sample" ? "cmp-dot control" : "cmp-dot") };
  }) : [];
  const outside = opts.legend === "right" || opts.legend === "bottom";
  const defBw = 84;
  let W = opts.width || Math.round(m.l + m.r + defBw * rows.length);
  let legend = legendOn ? legendBlock(legendEntries, { fontSize: fs, family: fam, horizontal: opts.legend === "bottom", maxWidth: W }) : null;
  const extraR = opts.legend === "right" ? legend.w + 10 : 0;
  if (opts.legend === "right" && !opts.width) W += extraR;
  const ratio = { "4:3": 3 / 4, "3:2": 2 / 3, "16:9": 9 / 16, "1:1": 1 }[opts.aspect];
  let H = ratio ? Math.round(W * ratio) : opts.height || Math.round(280 * k + titleBand + xLabelBand);
  const extraB = opts.legend === "bottom" ? legend.h + 6 : 0;
  if (opts.legend === "bottom" && !opts.height && !ratio) H += extraB;
  const plotR = W - m.r - extraR, plotB = H - m.b - extraB;
  const bw = (plotR - m.l) / rows.length;
  const Y = log ? logScale(dom.lo, dom.hi, plotB, m.t) : linearScale(dom.lo, dom.hi, plotB, m.t);
  // (equivalent to the original H − m.b − (v / top)(H − m.t − m.b) for a [0, top] domain)
  const base = log ? dom.lo : Math.max(dom.lo, 0);

  const g = [];
  for (const v of dom.ticks) {
    g.push({ tag: "line", a: { x1: m.l, x2: plotR, y1: Y(v), y2: Y(v) }, cls: "grid" });
    g.push({ tag: "text", a: { x: m.l - 6, y: Y(v) + 4 * k, "text-anchor": "end" }, cls: "tick", style: fsStyle(), text: tickText(v) });
  }
  if (opts.plateLine && plateSize > 0 && plateSize <= dom.hi && plateSize >= dom.lo) {
    g.push({ tag: "line", a: { x1: m.l, x2: plotR, y1: Y(plateSize), y2: Y(plateSize) }, cls: "ceiling", tip: t("plateSizeLine", { v: fmtNumber(plateSize, 1), u: unit }) });
    g.push({ tag: "text", a: { x: plotR, y: Y(plateSize) - 4, "text-anchor": "end" }, cls: "tick", style: fsStyle(), text: t("plateSize") });
  }
  const clipped = opts.yMode === "manual" || log || !(type === "bars" || opts.zero);
  const data = clipped ? [] : g;
  const above = []; // stars and labels stay outside the clip
  const maxChars = Math.max(4, Math.floor((13 * bw) / defBw / k));
  rows.forEach((r, i) => {
    const cx = m.l + bw * (i + 0.5);
    const c = colorOf(r), ctl = r.role !== "sample";
    const tip = `${rowLabel(r)}${ctl ? ` (${t(`role_${r.role}`)})` : ""}: ${fmtNumber(r.mean, 2)}${r.sd != null ? ` ± ${fmtNumber(r.sd, 2)}` : ""} ${unit} (n = ${r.n})`;
    const err = errs[i];
    if (type === "bars" && r.mean != null) {
      data.push({ tag: "rect", a: { x: cx - bw * 0.3, y: Y(Math.max(r.mean, base)), width: bw * 0.6, height: Math.max(0, Y(base) - Y(Math.max(r.mean, base))) },
        cls: ctl ? "cmp-bar control" : "cmp-bar", style: c ? { fill: withAlpha(c, 0.25), stroke: c } : undefined, tip });
    }
    if (type === "box" && boxes[i]) {
      const b = boxes[i], hw = bw * 0.25, cap = bw * 0.1;
      data.push({ tag: "path", a: { d: `M${cx},${Y(b.q3)}V${Y(b.hi)}M${cx},${Y(b.q1)}V${Y(b.lo)}M${cx - cap},${Y(b.hi)}H${cx + cap}M${cx - cap},${Y(b.lo)}H${cx + cap}` }, cls: "cmp-err", style: c ? { stroke: c } : undefined });
      data.push({ tag: "rect", a: { x: cx - hw, y: Y(b.q3), width: 2 * hw, height: Math.max(0, Y(b.q1) - Y(b.q3)) }, cls: ctl ? "cmp-box control" : "cmp-box", style: c ? { fill: withAlpha(c, 0.25), stroke: c } : undefined,
        tip: `${rowLabel(r)}: ${t("chMedian")} ${fmtNumber(b.median, 2)} · Q1–Q3 ${fmtNumber(b.q1, 2)}–${fmtNumber(b.q3, 2)} ${unit} (n = ${b.n})` });
      data.push({ tag: "line", a: { x1: cx - hw, x2: cx + hw, y1: Y(b.median), y2: Y(b.median) }, cls: "cmp-median", style: c ? { stroke: c } : undefined });
    }
    if (type === "dots" && r.mean != null) {
      data.push({ tag: "line", a: { x1: cx - bw * 0.24, x2: cx + bw * 0.24, y1: Y(r.mean), y2: Y(r.mean) }, cls: "cmp-mean", style: c ? { stroke: c } : undefined, tip });
    }
    if (err) {
      const y1 = Y(Math.min(err[1], dom.hi)), y2 = Y(Math.max(base, err[0]));
      data.push({ tag: "path", a: { d: `M${cx},${y1}V${y2}M${cx - 9},${y1}H${cx + 9}M${cx - 9},${y2}H${cx + 9}` }, cls: "cmp-err" });
    }
    // Technical replicates (individual plates) as small faint dots behind their biological replicate.
    if (opts.techReps && r.techAveraged) r.plates.forEach((p, j) => data.push({ tag: "circle", a: { cx: cx + ((j % 5) - 2) * 4, cy: Y(p.value), r: 2.2 }, cls: "cmp-plate", tip: `${p.img.name}: ${fmtNumber(p.value, 2)}` }));
    const shape = shapeOf(r);
    r.units.forEach((u, j) => {
      const x = cx + spread(j, r.units.length, bw * 0.42);
      const complete = u.plates.some((p) => p.complete);
      const tipU = `${u.bioRep != null ? `${t("short_bioRep")} ${u.bioRep}` : u.plates[0].img.name}: ${fmtNumber(u.value, 2)} ${unit}${complete ? ` (${t("complete")})` : ""}`;
      // Complete plates: hollow marker (a square for the default circles).
      const sh = complete && shape === "circle" ? "square" : shape;
      const cls = complete ? "cmp-dot complete" : ctl && c == null && type !== "bars" ? "cmp-dot control" : "cmp-dot";
      data.push(marker(sh, x, Y(u.value), 4.5, { cls, style: c ? (complete ? { stroke: c } : { fill: c }) : undefined, tip: tipU }));
    });
    if (opts.stars && r.stars) {
      // Above everything drawn for the condition: bar, error bar, whisker and the replicate dots.
      const top = Math.max(err?.[1] ?? -Infinity, boxes[i]?.hi ?? -Infinity, ...r.values.filter(Number.isFinite), r.mean ?? 0);
      above.push({ tag: "text", a: { x: cx, y: Math.max(m.t - 2, Y(Math.min(top, dom.hi))) - 8, "text-anchor": "middle" }, cls: "cmp-stars", style: fsStyle(1), text: r.stars });
    }
    const label = rowLabel(r);
    above.push({ tag: "text", a: { x: cx, y: plotB + 16 * k, "text-anchor": "middle" }, cls: "tick", style: fsStyle(),
      text: label.length > maxChars ? `${label.slice(0, maxChars - 1)}…` : label, tip: label });
    if (opts.nLabels) above.push({ tag: "text", a: { x: cx, y: plotB + 31 * k, "text-anchor": "middle" }, cls: "tick", style: fsStyle(), text: `n = ${r.n}` });
  });
  if (clipped) g.push({ tag: "g", clip: { x: m.l, y: m.t - 8, w: plotR - m.l + 8, h: plotB - m.t + 8 }, children: data });
  g.push(...above);
  g.push({ tag: "line", a: { x1: m.l, x2: m.l, y1: m.t, y2: plotB }, cls: "axis" }, { tag: "line", a: { x1: m.l, x2: plotR, y1: plotB, y2: plotB }, cls: "axis" });
  if (yLabel) {
    const ly = (m.t + plotB) / 2, lx = 14 * k;
    g.push({ tag: "text", a: { x: lx, y: ly, "text-anchor": "middle", transform: `rotate(-90 ${lx} ${ly})` }, cls: "axis-label", style: fsStyle(), text: yLabel });
  }
  if (xLabel) g.push({ tag: "text", a: { x: (m.l + plotR) / 2, y: plotB + 31 * k + xLabelBand + 2, "text-anchor": "middle" }, cls: "axis-label", style: fsStyle(), text: xLabel });
  if (titleText) g.push({ tag: "text", a: { x: W / 2, y: fs * 1.3 + 2, "text-anchor": "middle" }, cls: "chart-title", style: { "font-size": `${fs + 2 * k}px` }, text: titleText });
  if (legend) {
    if (opts.legend === "bottom") legend = legendBlock(legendEntries, { fontSize: fs, family: fam, horizontal: true, maxWidth: W });
    const o = legendOrigin(opts.legend, legend, { x: m.l, y: m.t, w: plotR - m.l, h: plotB - m.t }, { width: W, height: H });
    g.push(...legendItems(legend, o.x, o.y, { fontSize: fs, boxed: !outside }));
  }
  return { width: W, height: H, font: opts.font, fontSize: fs, items: g, title: titleText || title };
}

/** The plotted values of one family as CSV rows: one line per condition summary and per point. */
export function compareCsvRows(family, opts, { measure, group = "" }) {
  const rows = visibleRows(familyRows(family), opts);
  const errKind = opts.type === "box" ? "none" : opts.errors;
  const out = [["group", "condition", "role", "point", "replicate", "value", `unit`, "n", "error", "error_low", "error_high", "median", "q1", "q3", "p_adj", "stars"]];
  const u = unitOf(measure);
  for (const r of rows) {
    const e = errorRange(r, errKind), b = opts.type === "box" ? boxStats(r.values) : null;
    out.push([group, rowLabel(r), r.role, "mean", "", r.mean, u, r.n, e ? errKind : "", e?.[0], e?.[1], b?.median, b?.q1, b?.q3, r.isControl ? "" : r.pAdj, r.stars]);
    for (const un of r.units) out.push([group, rowLabel(r), r.role, "biological_replicate", un.bioRep ?? un.plates[0].img.name, un.value, u, "", "", "", "", "", "", "", "", ""]);
    if (opts.techReps && r.techAveraged) for (const p of r.plates) out.push([group, rowLabel(r), r.role, "plate", p.img.name, p.value, u, "", "", "", "", "", "", "", "", ""]);
  }
  return out;
}
