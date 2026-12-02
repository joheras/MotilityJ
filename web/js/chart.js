// Shared chart toolkit (pure, no DOM): scales, nice ticks, linear/log axes, error bars, box-plot statistics, dot
// spreading, palettes and markers, legend layout, text measuring with a fallback, chart options (defaults and
// migration-safe normalisation) and the serialisation of a chart "scene" to a standalone SVG file.
//
// A scene is { width, height, font, fontSize, items } where items are primitives
//   { tag: "line" | "rect" | "circle" | "path" | "polyline" | "text", a: { attributes }, cls, style, text, tip }
//   { tag: "g", clip: { x, y, w, h } | null, children: [...] }
// `cls` names a role ("grid", "axis", "cmp-bar control"…): on screen it becomes the CSS class (theme colours from
// CSS variables, see styles.css), in exported files PRINT_STYLE gives it explicit, theme-independent colours.
// `style` holds explicit values (custom colours, font size) that win in both cases.

// ------------------------------------------------------------------ scales
/** Linear map of [d0, d1] onto [r0, r1]. */
export function linearScale(d0, d1, r0, r1) {
  const k = d1 !== d0 ? (r1 - r0) / (d1 - d0) : 0;
  const f = (v) => r0 + (v - d0) * k;
  f.invert = (y) => d0 + (k ? (y - r0) / k : 0);
  f.domain = [d0, d1];
  f.log = false;
  return f;
}

/** Log10 map of [d0, d1] (both > 0) onto [r0, r1]; values ≤ 0 go to the low end. */
export function logScale(d0, d1, r0, r1) {
  const l0 = Math.log10(d0), l1 = Math.log10(d1);
  const k = l1 !== l0 ? (r1 - r0) / (l1 - l0) : 0;
  const f = (v) => r0 + ((v > 0 ? Math.log10(v) : l0) - l0) * k;
  f.invert = (y) => 10 ** (l0 + (k ? (y - r0) / k : 0));
  f.domain = [d0, d1];
  f.log = true;
  return f;
}

// ------------------------------------------------------------------- ticks
/**
 * Round tick values covering [lo, hi] with about `n` intervals. The step is the smallest of steps × 10^k that is ≥
 * (hi − lo) / n. Kinetics charts use [1, 2, 5, 10], the comparison plot [1, 2, 2.5, 5, 10].
 */
export function niceTicks(lo, hi, n = 5, steps = [1, 2, 5, 10]) {
  const span = hi - lo;
  if (!(span > 0) || !(n > 0)) return Number.isFinite(lo) ? [lo] : [];
  const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p;
  const step = (steps.find((k) => f <= k + 1e-9) ?? 10) * p;
  const out = [];
  for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9 * span; v += step) out.push(Math.round(v / step) * step || 0); // || 0: no "-0"
  return out;
}

/** Smallest "nice" number (1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8 × 10^k) ≥ v; 1 when v ≤ 0. */
export function niceMax(v) {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), f = v / p;
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 10].find((n) => f <= n + 1e-9) || 10) * p;
}

const LOG_STEPS = [1, 2, 5];
/** Largest 1-2-5 × 10^k ≤ v (v > 0). */
export function logFloor(v) {
  const p = 10 ** Math.floor(Math.log10(v) + 1e-12);
  return [...LOG_STEPS].reverse().map((k) => k * p).find((x) => x <= v * (1 + 1e-9)) ?? p;
}
/** Smallest 1-2-5 × 10^k ≥ v (v > 0). */
export function logCeil(v) {
  const p = 10 ** Math.floor(Math.log10(v) + 1e-12);
  return [...LOG_STEPS, 10].map((k) => k * p).find((x) => x >= v * (1 - 1e-9));
}

/** Ticks of a log axis on [lo, hi]: powers of ten, plus 2 and 5 × 10^k when the range spans few decades. */
export function logTicks(lo, hi) {
  if (!(lo > 0) || !(hi > lo)) return lo > 0 ? [lo] : [];
  const decades = Math.log10(hi / lo);
  const mult = decades <= 1.2 ? [1, 2, 3, 5, 7] : decades <= 3 ? [1, 2, 5] : [1];
  const out = [];
  for (let e = Math.floor(Math.log10(lo)) - 1; e <= Math.ceil(Math.log10(hi)); e++) {
    for (const m of mult) {
      const v = Number((m * 10 ** e).toPrecision(12));
      if (v >= lo * (1 - 1e-9) && v <= hi * (1 + 1e-9)) out.push(v);
    }
  }
  return out;
}

/** Decimals that show every tick of a list distinctly (0 for integers). */
export function tickDecimals(ticks) {
  let d = 0;
  for (const v of ticks) {
    while (d < 6 && Math.abs(Math.round(v * 10 ** d) - v * 10 ** d) > 1e-6 * 10 ** d) d++;
  }
  return d;
}

/** Tick label decimals of the kinetics charts: none from 10 (or for integers), one below. */
export const kineticsDecimals = (v) => (Math.abs(v) >= 10 || Number.isInteger(v) ? 0 : 1);
/** Tick label decimals of the comparison plot: one for fractional values. */
export const compareDecimals = (v) => (v % 1 ? 1 : 0);

/**
 * The y axis of a chart from data values and options:
 * { lo, hi, ticks } with lo/hi the domain. auto: [0 or data min, data max × pad], made nice with `nice`.
 */
export function yDomain(values, { log = false, mode = "auto", min = null, max = null, zero = true, pad = 1.12, n = 5, steps, nice = null } = {}) {
  const vs = values.filter(Number.isFinite);
  if (log) {
    const pos = vs.filter((v) => v > 0);
    let lo = mode === "manual" && min > 0 ? min : pos.length ? logFloor(Math.min(...pos)) : 1;
    let hi = mode === "manual" && max > 0 ? max : pos.length ? logCeil(Math.max(...pos) * (1 + (pad - 1) / 2)) : 10;
    if (!(hi > lo)) hi = lo * 10;
    return { lo, hi, ticks: logTicks(lo, hi) };
  }
  const dataMax = vs.length ? Math.max(...vs) : 1, dataMin = vs.length ? Math.min(...vs) : 0;
  let lo = zero ? Math.min(0, dataMin) : dataMin - (dataMax - dataMin) * (pad - 1);
  let hi = dataMax * pad;
  if (!zero && hi <= lo) hi = lo + 1;
  if (nice) hi = nice(hi);
  if (!zero) {
    const t = niceTicks(lo, hi, n, steps);
    const step = t.length > 1 ? t[1] - t[0] : 1;
    lo = Math.floor(lo / step + 1e-9) * step;
  }
  if (mode === "manual") {
    if (Number.isFinite(min)) lo = min;
    if (Number.isFinite(max)) hi = max;
  }
  if (!(hi > lo)) hi = lo + 1;
  return { lo, hi, ticks: niceTicks(lo, hi, n, steps) };
}

// ------------------------------------------------------------ statistics
/** The error interval of a summary row { mean, sd, sem, ciLow, ciHigh } as [lo, hi], or null. */
export function errorRange(r, kind = "sd") {
  if (r?.mean == null || !Number.isFinite(r.mean) || kind === "none") return null;
  if (kind === "sem") return r.sem != null && Number.isFinite(r.sem) ? [r.mean - r.sem, r.mean + r.sem] : null;
  if (kind === "ci") return r.ciLow != null && r.ciHigh != null && Number.isFinite(r.ciLow) ? [r.ciLow, r.ciHigh] : null;
  return r.sd != null && Number.isFinite(r.sd) ? [r.mean - r.sd, r.mean + r.sd] : null;
}

/** Quantile with linear interpolation (R type 7, numpy's default) of sorted values. */
export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q, lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

/** Box-plot statistics: quartiles, median and Tukey whiskers (furthest values within 1.5 IQR), outliers. */
export function boxStats(values) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  const q1 = quantile(v, 0.25), med = quantile(v, 0.5), q3 = quantile(v, 0.75), iqr = q3 - q1;
  const inside = v.filter((x) => x >= q1 - 1.5 * iqr - 1e-12 && x <= q3 + 1.5 * iqr + 1e-12);
  return { q1, median: med, q3, lo: inside[0], hi: inside[inside.length - 1], outliers: v.filter((x) => !inside.includes(x)), n: v.length };
}

/** Horizontal offset of dot j of n spread evenly over `width` (centred; 0 for a single dot). */
export const spread = (j, n, width) => (n > 1 ? (j / (n - 1) - 0.5) * width : 0);

// --------------------------------------------------------- palettes, markers
export const PALETTES = {
  theme: null, // the app colours (accent, grey for controls)
  okabe: ["#0072B2", "#E69F00", "#009E73", "#CC79A7", "#56B4E9", "#D55E00", "#F0E442", "#000000"], // Okabe & Ito, colour-blind safe
  tol: ["#4477AA", "#EE6677", "#228833", "#CCBB44", "#66CCEE", "#AA3377", "#BBBBBB"], // Paul Tol "bright", colour-blind safe
  viridis: ["#440154", "#3B528B", "#21918C", "#5EC962", "#FDE725"],
  grey: ["#222222", "#555555", "#888888", "#AAAAAA", "#CCCCCC"],
};
export const PALETTE_NAMES = Object.keys(PALETTES);
/** Colour of series i in a palette (with per-key overrides); null = theme colours (CSS). */
export function seriesColor(palette, i, override = null) {
  if (override && /^#[0-9a-f]{6}$/i.test(override)) return override;
  const p = PALETTES[palette];
  if (!p) return null;
  if (palette === "viridis" || palette === "grey") return p[i % p.length];
  return p[i % p.length];
}
/** Spreads a sequential palette over n series (viridis, grey) instead of cycling. */
export function sequentialColor(palette, i, n) {
  const p = PALETTES[palette];
  if (!p) return null;
  if (palette !== "viridis" && palette !== "grey") return p[i % p.length];
  if (n <= 1) return p[0];
  const x = (i / (n - 1)) * (p.length - 1), a = Math.floor(x), b = Math.min(p.length - 1, a + 1), f = x - a;
  const c = (hex, k) => parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
  return "#" + [0, 1, 2].map((k) => Math.round(c(p[a], k) + (c(p[b], k) - c(p[a], k)) * f).toString(16).padStart(2, "0")).join("");
}

export const MARKERS = ["circle", "square", "triangle", "diamond"];
/** A marker primitive of "radius" r centred on (x, y). */
export function marker(shape, x, y, r, extra = {}) {
  switch (shape) {
    case "square": return { tag: "rect", a: { x: x - r, y: y - r, width: 2 * r, height: 2 * r }, ...extra };
    case "triangle": { const k = r * 1.25; return { tag: "path", a: { d: `M${f2(x)},${f2(y - k)}L${f2(x + k * 0.866)},${f2(y + k * 0.5)}L${f2(x - k * 0.866)},${f2(y + k * 0.5)}Z` }, ...extra }; }
    case "diamond": { const k = r * 1.3; return { tag: "path", a: { d: `M${f2(x)},${f2(y - k)}L${f2(x + k)},${f2(y)}L${f2(x)},${f2(y + k)}L${f2(x - k)},${f2(y)}Z` }, ...extra }; }
    default: return { tag: "circle", a: { cx: x, cy: y, r }, ...extra };
  }
}
const f2 = (v) => Math.round(v * 100) / 100;

// ---------------------------------------------------------------- text
let measurer = null;
/** Installs a text measurer (str, sizePx, family) -> width px (e.g. canvas measureText); null = estimate. */
export function setTextMeasurer(fn) { measurer = fn; }
/** Width of a string in px: the installed measurer, or an estimate from average glyph widths of sans fonts. */
export function textWidth(str, size = 12, family = "sans-serif") {
  const s = String(str ?? "");
  if (measurer) { try { const w = measurer(s, size, family); if (Number.isFinite(w)) return w; } catch { /* fall back */ } }
  let em = 0;
  for (const ch of s) em += /[iljtf.,;:!'|]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9]/.test(ch) ? 0.64 : ch === " " ? 0.28 : 0.53;
  return em * size;
}
/** The label cut with "…" so that it fits in maxWidth px. */
export function fitText(str, maxWidth, size = 12, family) {
  const s = String(str ?? "");
  if (textWidth(s, size, family) <= maxWidth) return s;
  let lo = 0, hi = s.length;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (textWidth(`${s.slice(0, mid)}…`, size, family) <= maxWidth) lo = mid; else hi = mid - 1; }
  return `${s.slice(0, lo)}…`;
}

// --------------------------------------------------------------- legend
export const LEGEND_POSITIONS = ["none", "top-right", "top-left", "bottom-right", "bottom-left", "right", "bottom"];
/**
 * Size and entry offsets of a legend. items: [{ label, color, marker?, kind: "dot" | "line" | "bar" | "area", dash?, cls? }].
 * Vertical list, or a wrapped row (`horizontal`) no wider than maxWidth.
 */
export function legendBlock(items, { fontSize = 12, family, horizontal = false, maxWidth = Infinity } = {}) {
  const pad = 6, sw = 16, gap = 6, lh = Math.round(fontSize * 1.45);
  const widths = items.map((it) => sw + gap + textWidth(it.label, fontSize, family));
  const entries = [];
  let w = 0, h = 0;
  if (horizontal) {
    let x = pad, y = pad;
    widths.forEach((iw, i) => {
      if (x > pad && x + iw > maxWidth - pad) { x = pad; y += lh; }
      entries.push({ dx: x, dy: y, item: items[i] });
      x += iw + 14;
      w = Math.max(w, x - 14 + pad);
    });
    h = items.length ? y + lh + pad : 0;
  } else {
    items.forEach((it, i) => entries.push({ dx: pad, dy: pad + i * lh, item: it }));
    w = items.length ? Math.max(...widths) + 2 * pad : 0;
    h = items.length ? items.length * lh + 2 * pad : 0;
  }
  return { w: Math.ceil(w), h: Math.ceil(h), lh, sw, gap, entries };
}

/** Top-left corner of a legend block for a position, inside the plot box { x, y, w, h } or outside (right/bottom). */
export function legendOrigin(position, block, plot, { width, height } = {}) {
  const m = 6;
  switch (position) {
    case "top-left": return { x: plot.x + m, y: plot.y + m };
    case "bottom-right": return { x: plot.x + plot.w - block.w - m, y: plot.y + plot.h - block.h - m };
    case "bottom-left": return { x: plot.x + m, y: plot.y + plot.h - block.h - m };
    case "right": return { x: width - block.w - 4, y: plot.y };
    case "bottom": return { x: Math.max(4, (width - block.w) / 2), y: height - block.h - 2 };
    default: return { x: plot.x + plot.w - block.w - m, y: plot.y + m };
  }
}

/** Primitives of a legend block placed at (x, y). */
export function legendItems(block, x, y, { fontSize = 12, boxed = true } = {}) {
  const out = [];
  if (boxed) out.push({ tag: "rect", a: { x, y, width: block.w, height: block.h, rx: 4 }, cls: "legend-box" });
  for (const { dx, dy, item } of block.entries) {
    const cx = x + dx + block.sw / 2, cy = y + dy + block.lh / 2;
    const color = item.color;
    const st = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
    if (item.kind === "line") out.push({ tag: "line", a: { x1: x + dx, x2: x + dx + block.sw, y1: cy, y2: cy }, cls: item.cls || "legend-line", style: st({ stroke: color, "stroke-dasharray": item.dash }) });
    else if (item.kind === "bar" || item.kind === "area") out.push({ tag: "rect", a: { x: x + dx + 2, y: cy - 5, width: block.sw - 4, height: 10 }, cls: item.cls || "legend-bar", style: st(color ? { fill: item.kind === "bar" ? withAlpha(color, 0.3) : color, stroke: item.kind === "bar" ? color : null } : {}) });
    else out.push(marker(item.marker || "circle", cx, cy, 4.5, { cls: item.cls || "legend-dot", style: st({ fill: color }) }));
    out.push({ tag: "text", a: { x: x + dx + block.sw + block.gap, y: cy + fontSize * 0.35 }, cls: "legend-text", style: { "font-size": `${fontSize}px` }, text: item.label });
  }
  return out;
}

/** "#rrggbb" + alpha -> "rgba(…)" (light fills of bars and boxes in custom colours). */
export function withAlpha(hex, a) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || "")) return hex;
  const n = (k) => parseInt(hex.slice(1 + 2 * k, 3 + 2 * k), 16);
  return `rgba(${n(0)}, ${n(1)}, ${n(2)}, ${a})`;
}

// --------------------------------------------------------------- options
export const FONTS = {
  sans: 'Inter, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
  arial: "Arial, Helvetica, sans-serif",
  helvetica: '"Helvetica Neue", Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, serif',
  georgia: "Georgia, serif",
  mono: '"Courier New", ui-monospace, monospace',
};
export const ASPECTS = { free: null, "4:3": 3 / 4, "3:2": 2 / 3, "16:9": 9 / 16, "1:1": 1 };
export const ERROR_KINDS = ["sd", "sem", "ci", "none"];
export const COMPARE_TYPES = ["bars", "dots", "box"];
export const KINETICS_TYPES = ["both", "points", "lines"];

const COMMON = {
  title: null, xLabel: null, yLabel: null, // null = default text; "" = hidden
  yMode: "auto", yMin: null, yMax: null, zero: true, log: false, yTicks: 5, decimals: null, // decimals null = auto
  palette: "theme", colors: {}, markers: {}, marker: "circle", order: [], hidden: [],
  legend: "none", font: "sans", fontSize: 12, width: null, height: null, aspect: "free",
  dpi: 300, background: "white",
};
export const CHART_DEFAULTS = {
  compare: { ...COMMON, type: "bars", errors: "sd", stars: true, nLabels: true, plateLine: true, techReps: true },
  kinetics: { ...COMMON, type: "both", fit: true, window: true, markersOn: true, ceiling: true, colorByTime: true },
};

const ENUMS = {
  yMode: ["auto", "manual"], palette: PALETTE_NAMES, marker: MARKERS, legend: LEGEND_POSITIONS, font: Object.keys(FONTS),
  aspect: Object.keys(ASPECTS), background: ["white", "transparent"], errors: ERROR_KINDS,
};
const RANGES = { yTicks: [2, 12], decimals: [0, 6], fontSize: [6, 32], width: [160, 3000], height: [120, 3000], dpi: [50, 1200] };

/**
 * Chart options of a kind ("compare" | "kinetics") from a stored value: unknown keys dropped, wrong types and
 * out-of-range values replaced by the defaults, so older or hand-edited records (and backups) always load.
 */
export function normalizeChartOpts(kind, raw) {
  const def = CHART_DEFAULTS[kind] || CHART_DEFAULTS.compare;
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const [k, d] of Object.entries(def)) {
    const v = src[k];
    if (v === undefined) { out[k] = clone(d); continue; }
    if (k === "type") out[k] = (kind === "kinetics" ? KINETICS_TYPES : COMPARE_TYPES).includes(v) ? v : d;
    else if (ENUMS[k]) out[k] = ENUMS[k].includes(v) ? v : d;
    else if (k === "title" || k === "xLabel" || k === "yLabel") out[k] = v === null || typeof v === "string" ? (v === null ? null : v.slice(0, 300)) : d;
    else if (k === "yMin" || k === "yMax") out[k] = v === null || Number.isFinite(v) ? v : d;
    else if (RANGES[k]) {
      const [lo, hi] = RANGES[k];
      out[k] = v === null && d === null ? null : Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d;
    } else if (k === "colors") out[k] = pickObj(v, (x) => typeof x === "string" && /^#[0-9a-f]{6}$/i.test(x));
    else if (k === "markers") out[k] = pickObj(v, (x) => MARKERS.includes(x));
    else if (k === "order" || k === "hidden") out[k] = Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 500) : [];
    else if (typeof d === "boolean") out[k] = typeof v === "boolean" ? v : d;
    else out[k] = d;
  }
  if (out.decimals != null) out.decimals = Math.round(out.decimals);
  if (out.yTicks != null) out.yTicks = Math.round(out.yTicks);
  return out;
}
const clone = (d) => (Array.isArray(d) ? [...d] : d && typeof d === "object" ? { ...d } : d);
const pickObj = (v, ok) => (v && typeof v === "object" && !Array.isArray(v)
  ? Object.fromEntries(Object.entries(v).filter(([k, x]) => typeof k === "string" && ok(x)).slice(0, 500)) : {});

/** The chart options of an experiment for a key ("compare", "kineticsArea", "kineticsRadius"). */
export const chartKind = (key) => (key.startsWith("kinetics") ? "kinetics" : "compare");
export const chartOpts = (exp, key) => normalizeChartOpts(chartKind(key), exp?.charts?.[key]);

/** Keys of `all` in display order: `order` first (when present), the rest in their natural order. */
export function orderKeys(all, order = []) {
  const set = new Set(all);
  const head = order.filter((k) => set.has(k));
  const seen = new Set(head);
  return [...head, ...all.filter((k) => !seen.has(k))];
}

/** Moves key one step (dir −1 / +1) in the order of `all`; returns the new full order. */
export function moveKey(all, order, key, dir) {
  const list = orderKeys(all, order);
  const i = list.indexOf(key), j = i + dir;
  if (i < 0 || j < 0 || j >= list.length) return list;
  [list[i], list[j]] = [list[j], list[i]];
  return list;
}

/** Total size of a chart: default size, or the options (width, and height or the aspect ratio). */
export function chartSize(opts, defW, defH) {
  const w = opts.width || defW;
  const ratio = ASPECTS[opts.aspect];
  const hgt = ratio ? Math.round(w * ratio) : opts.height || defH;
  return { width: Math.round(w), height: Math.round(hgt) };
}

// ------------------------------------------------------------ SVG export
/** Explicit colours of the roles in exported files (light theme of the app, independent of the screen theme). */
export const PRINT_STYLE = {
  grid: { stroke: "#dde3e9", "stroke-width": 1 },
  axis: { stroke: "#5f6b78", "stroke-width": 1 },
  tick: { fill: "#5f6b78" },
  "axis-label": { fill: "#5f6b78" },
  "chart-title": { fill: "#17202a", "font-weight": 600 },
  "fit-window": { fill: "#e0f2ef" },
  "fit-line": { stroke: "#0f766e", "stroke-width": 2, "stroke-dasharray": "7 4", fill: "none" },
  "series-line": { fill: "none", stroke: "#5f6b78", "stroke-width": 1.2, "stroke-opacity": 0.6 },
  ceiling: { stroke: "#22d3ee", "stroke-width": 1.5, "stroke-dasharray": "3 3" },
  marker: { stroke: "#c0392b", "stroke-width": 1.2, "stroke-dasharray": "2 3" },
  "kin-dot": { stroke: "#ffffff", "stroke-width": 1 },
  "kin-dot complete": { fill: "#ffffff", "stroke-width": 2.5 },
  "cmp-bar": { fill: "#e0f2ef", stroke: "#0f766e", "stroke-width": 1 },
  "cmp-bar control": { fill: "#f0f3f6", stroke: "#5f6b78" },
  "cmp-box": { fill: "#e0f2ef", stroke: "#0f766e", "stroke-width": 1.2 },
  "cmp-box control": { fill: "#f0f3f6", stroke: "#5f6b78" },
  "cmp-median": { stroke: "#17202a", "stroke-width": 2 },
  "cmp-mean": { stroke: "#17202a", "stroke-width": 2 },
  "cmp-err": { stroke: "#17202a", "stroke-width": 1.5, fill: "none" },
  "cmp-dot": { fill: "#0f766e", stroke: "#ffffff", "stroke-width": 1 },
  "cmp-dot control": { fill: "#5f6b78" },
  "cmp-dot complete": { fill: "#ffffff", stroke: "#92400e", "stroke-width": 2 },
  "cmp-plate": { fill: "#5f6b78", "fill-opacity": 0.45 },
  "cmp-stars": { fill: "#17202a", "font-weight": 700 },
  "legend-box": { fill: "#ffffff", "fill-opacity": 0.85, stroke: "#dde3e9" },
  "legend-text": { fill: "#17202a" },
  "legend-dot": { fill: "#0f766e", stroke: "#ffffff", "stroke-width": 1 },
  "legend-line": { stroke: "#5f6b78", "stroke-width": 2 },
  "legend-bar": { fill: "#e0f2ef", stroke: "#0f766e" },
};

/** Explicit style of a primitive in exported files: its role classes (base first), then its own style. */
export function printStyle(item, table = PRINT_STYLE) {
  const out = {};
  if (item.cls) {
    const parts = item.cls.split(/\s+/);
    Object.assign(out, table[parts[0]]);
    for (const p of parts.slice(1)) Object.assign(out, table[`${parts[0]} ${p}`]);
  }
  return Object.assign(out, item.style);
}

const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const num = (v) => (typeof v === "number" ? String(Math.round(v * 1000) / 1000) : v);

/** A standalone SVG file of a scene, with explicit colours and fonts (no CSS, no app theme). */
export function sceneToSvg(scene, { background = "white", table = PRINT_STYLE } = {}) {
  let clip = 0;
  const family = FONTS[scene.font] || FONTS.sans;
  const attrs = (o) => Object.entries(o).filter(([, v]) => v != null && v !== "").map(([k, v]) => ` ${k}="${esc(num(v))}"`).join("");
  const write = (items) => items.map((it) => {
    if (it.tag === "g") {
      if (!it.clip) return `<g>${write(it.children)}</g>`;
      const id = `clip${++clip}`;
      const c = it.clip;
      return `<defs><clipPath id="${id}"><rect${attrs({ x: c.x, y: c.y, width: c.w, height: c.h })}/></clipPath></defs><g clip-path="url(#${id})">${write(it.children)}</g>`;
    }
    const st = printStyle(it, table);
    if (it.tag === "text" && !st["font-size"]) st["font-size"] = `${scene.fontSize || 12}px`;
    if (st["font-size"]) st["font-size"] = String(st["font-size"]).replace(/px$/, "");
    const body = it.tag === "text" ? esc(it.text ?? "") : "";
    return it.tag === "text" ? `<text${attrs(it.a)}${attrs(st)}>${body}</text>` : `<${it.tag}${attrs(it.a)}${attrs(st)}/>`;
  }).join("\n");
  const W = scene.width, H = scene.height;
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${esc(family)}">\n`
    + (background === "white" ? `<rect width="${W}" height="${H}" fill="#ffffff"/>\n` : "")
    + write(scene.items) + "\n</svg>\n";
}

/** Rows of a CSV as text (comma separated, quoted when needed). */
export function csvText(rows) {
  const cell = (v) => {
    const s = v == null ? "" : typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}
