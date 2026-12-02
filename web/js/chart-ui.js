// Charts on screen and their "Edit chart" dialog: renders a chart scene (chart.js) as SVG with the theme colours
// (CSS classes), a small toolbar under each chart (Edit, Export: SVG, PNG, CSV, copy data), and the dialog with a
// live preview of the exported file. Options are saved per chart in the experiment record (exp.charts[key]).
import * as db from "./db.js";
import { h, s } from "./dom.js";
import { ASPECTS, COMPARE_TYPES, ERROR_KINDS, FONTS, KINETICS_TYPES, LEGEND_POSITIONS, MARKERS, PALETTE_NAMES,
  chartKind, chartOpts, csvText, moveKey, normalizeChartOpts, orderKeys, sceneToSvg, sequentialColor, setTextMeasurer } from "./chart.js";
import { download, pngWithDpi, safeFileName } from "./export.js";
import { t } from "./i18n.js";
import { busy, idle, menu, modal, showError, toast } from "./ui.js";

const MAX_PX = 16000; // longest side of an exported PNG

// Real text widths for layout (legend, margins), measured on a canvas.
let measureCtx = null;
setTextMeasurer((str, size, family) => {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  measureCtx.font = `${size}px ${family || FONTS.sans}`;
  return measureCtx.measureText(str).width;
});

// ---------------------------------------------------------------- render
/** SVG element of a scene for the page: roles as CSS classes (theme colours), explicit styles inline. */
export function sceneSvg(scene, { label = "", maxWidth = null } = {}) {
  let clip = 0;
  const uid = Math.random().toString(36).slice(2);
  const build = (items) => items.map((it) => {
    if (it.tag === "g") {
      if (!it.clip) return s("g", null, build(it.children));
      const id = `clip-${uid}-${++clip}`;
      return [s("defs", null, s("clipPath", { id }, s("rect", { x: it.clip.x, y: it.clip.y, width: it.clip.w, height: it.clip.h }))),
        s("g", { "clip-path": `url(#${id})` }, build(it.children))];
    }
    const el = s(it.tag, { ...it.a, class: it.cls || null }, it.text != null ? it.text : null, it.tip ? s("title", null, it.tip) : null);
    if (it.style) for (const [k, v] of Object.entries(it.style)) if (v != null) el.style.setProperty(k, String(v));
    return el;
  });
  const svg = s("svg", { viewBox: `0 0 ${scene.width} ${scene.height}`, style: maxWidth ? `max-width: ${maxWidth}px` : null, role: "img", "aria-label": label }, build(scene.items));
  if (scene.font && scene.font !== "sans") svg.style.fontFamily = FONTS[scene.font];
  return svg;
}

// ---------------------------------------------------------------- export
const toBlob = (cv, type) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error("canvas"))), type));

export const svgFileBlob = (scene, opts) => new Blob([sceneToSvg(scene, { background: opts.background })], { type: "image/svg+xml" });

/** PNG size in pixels of a scene at a resolution (chart units are CSS px = 1/96 in). */
export function pngPixels(scene, dpi) {
  const k = dpi / 96;
  return { width: Math.round(scene.width * k), height: Math.round(scene.height * k), k };
}

/** The exported SVG drawn on a canvas at `dpi`, as a PNG file that opens at that resolution. */
export async function pngFileBlob(scene, opts) {
  const { width, height, k } = pngPixels(scene, opts.dpi);
  if (Math.max(width, height) > MAX_PX) throw new Error(t("chTooLarge", { w: width, h: height }));
  const url = URL.createObjectURL(svgFileBlob(scene, opts));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const cv = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = cv.getContext("2d");
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.drawImage(img, 0, 0, scene.width, scene.height);
    const raw = new Uint8Array(await (await toBlob(cv, "image/png")).arrayBuffer());
    return new Blob([pngWithDpi(raw, opts.dpi)], { type: "image/png" });
  } finally { URL.revokeObjectURL(url); }
}

async function copyCsv(rows) {
  const text = csvText(rows);
  try {
    await navigator.clipboard.writeText(text);
    toast(t("chCopied", { n: rows.length - 1 }), "ok");
  } catch {
    download(new Blob(["﻿" + text], { type: "text/csv;charset=utf-8" }), "chart-data.csv");
  }
}

async function exportChart(kind, scene, opts, rows, base) {
  try {
    if (kind === "svg") download(svgFileBlob(scene, opts), `${base}.svg`);
    else if (kind === "png") { busy(t("chRendering")); download(await pngFileBlob(scene, opts), `${base}.png`); }
    else if (kind === "csv") download(new Blob(["﻿" + csvText(rows)], { type: "text/csv;charset=utf-8" }), `${base}.csv`);
    else if (kind === "copy") await copyCsv(rows);
  } catch (e) { showError(e); } finally { idle(); }
}

// ------------------------------------------------------------ persistence
/** Saves the options of chart `key` in the experiment (null = back to the defaults). Mutates exp. */
export async function saveChartOpts(exp, key, opts) {
  const fresh = (await db.getExperiment(exp.id)) || exp; // other pages may have saved the experiment meanwhile
  const charts = { ...(fresh.charts || {}) };
  if (opts) charts[key] = opts; else delete charts[key];
  fresh.charts = charts;
  fresh.updated = Date.now();
  await db.putExperiment(fresh);
  exp.charts = charts;
  exp.updated = fresh.updated;
}

// ------------------------------------------------------------------ chart
/**
 * A chart on the page with its toolbar. spec:
 *   exp, key ("compare", "kineticsArea", "kineticsRadius"), build(opts, { inSvgTitle }) -> scene | null,
 *   csv(opts) -> rows, caption (default title shown above the chart; "" = none), fileBase, series: [{ key, label }],
 *   className, maxWidth(scene) -> px | null, onSaved() (redraw after the options changed), editorNote
 */
export function chartBlock(spec) {
  const opts = chartOpts(spec.exp, spec.key);
  const scene = spec.build(opts, { inSvgTitle: false });
  if (!scene) return null;
  const caption = opts.title ?? spec.caption ?? "";
  const label = scene.title || caption || spec.ariaLabel || "";
  const exported = () => spec.build(opts, { inSvgTitle: true });
  const base = safeFileName(spec.fileBase);
  const tools = h("div", { class: "chart-tools" },
    h("button", { class: "small ghost", type: "button", onclick: () => chartEditor(spec) }, "✎ ", t("chEdit")),
    menu(`⤓ ${t("chExport")}`, [
      { label: t("chSvg"), onClick: () => exportChart("svg", exported(), opts, null, base) },
      { label: t("chPng", { dpi: opts.dpi }), onClick: () => exportChart("png", exported(), opts, null, base) },
      { label: t("chCsv"), onClick: () => exportChart("csv", null, opts, spec.csv(opts), base) },
      { label: t("chCopyData"), onClick: () => exportChart("copy", null, opts, spec.csv(opts), base) },
    ], { className: "chart-menu small" }));
  return h("figure", { class: ["chart", spec.className] }, caption ? h("figcaption", null, caption) : null,
    sceneSvg(scene, { label, maxWidth: spec.maxWidth ? spec.maxWidth(scene, opts) : null }), tools);
}

// ----------------------------------------------------------------- editor
const THEME_COLORS = { sample: "#0f766e", control: "#5f6b78" };

/** The "Edit chart" dialog: options with a live preview of the exported file. Saves on "Save". */
export async function chartEditor(spec) {
  const kind = chartKind(spec.key);
  let o = chartOpts(spec.exp, spec.key);
  const base = safeFileName(spec.fileBase);
  const preview = h("div", { class: "chart-preview", "aria-live": "polite" });
  const sizeInfo = h("p", { class: "muted small" });
  const controls = h("div", { class: "fig-controls chart-controls" });
  let timer = null;

  const update = (rebuild = false) => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (rebuild) fill(); redraw(); }, 60);
  };
  const set = (k, v, rebuild = false) => { o = normalizeChartOpts(kind, { ...o, [k]: v }); update(rebuild); };

  const opt = (value, label) => h("option", { value }, label);
  const field = (label, input, hint = null) => h("label", { class: "fig-field" }, h("span", null, label), input, hint && h("small", { class: "muted" }, hint));
  const select = (k, options, rebuild = false) => {
    const el = h("select", { onchange: () => set(k, el.value, rebuild) }, options.map(([v, l]) => opt(v, l)));
    el.value = String(o[k]);
    return el;
  };
  const check = (k, label, { disabled = false, rebuild = false } = {}) => {
    const el = h("input", { type: "checkbox", checked: !!o[k], disabled, onchange: () => set(k, el.checked, rebuild) });
    return h("label", { class: "check" }, el, " ", label);
  };
  const text = (k, placeholder) => {
    const el = h("input", { value: o[k] ?? "", placeholder, maxlength: 300,
      oninput: () => set(k, el.value === "" && !hide.checked ? null : el.value) });
    // An empty field means "default"; tick "hide" to remove the text.
    const hide = h("input", { type: "checkbox", checked: o[k] === "", title: t("chHideText"),
      onchange: () => { if (hide.checked) { el.value = ""; set(k, ""); } else set(k, el.value || null); el.disabled = hide.checked; } });
    el.disabled = hide.checked;
    return h("div", { class: "fig-row chart-text" }, el, h("label", { class: "check small" }, hide, " ", t("chHide")));
  };
  const number = (k, { min, max, step = "any", placeholder = "" } = {}) => {
    const el = h("input", { type: "number", min, max, step, value: o[k] ?? "", placeholder, class: "fig-num",
      oninput: () => {
        if (el.value.trim() === "") { set(k, null); return; }
        const v = Number(el.value.replace(",", "."));
        if (Number.isFinite(v)) set(k, v);
      } });
    return el;
  };

  // Series (conditions, or the layers of a kinetics chart): show, order, colour, marker.
  const seriesBox = h("div", { class: "chart-series" });
  function seriesColorOf(it, i, n) {
    return o.colors[it.key] || sequentialColor(o.palette, i, n) || (it.control ? THEME_COLORS.control : it.color || THEME_COLORS.sample);
  }
  function fillSeries() {
    const keys = spec.series.map((x) => x.key);
    const byKey = new Map(spec.series.map((x) => [x.key, x]));
    const ordered = spec.orderable ? orderKeys(keys, o.order) : keys;
    let dragKey = null;
    seriesBox.replaceChildren(...ordered.map((k, i) => {
      const it = byKey.get(k);
      const shown = h("input", { type: "checkbox", checked: !o.hidden.includes(k), "aria-label": t("chShow"),
        onchange: () => set("hidden", shown.checked ? o.hidden.filter((x) => x !== k) : [...o.hidden, k]) });
      const color = h("input", { type: "color", class: "fig-color", value: seriesColorOf(it, i, ordered.length), "aria-label": t("chColor"),
        oninput: () => set("colors", { ...o.colors, [k]: color.value }) });
      const reset = h("button", { type: "button", class: "small ghost", title: t("chResetColor"), "aria-label": t("chResetColor"),
        onclick: () => { const c = { ...o.colors }; delete c[k]; set("colors", c, true); } }, "↺");
      const mk = it.marker ? h("select", { class: "chart-marker", "aria-label": t("chMarker"), onchange: () => set("markers", { ...o.markers, [k]: mk.value }) },
        MARKERS.map((m) => opt(m, t(`chMarker_${m}`)))) : null;
      if (mk) mk.value = o.markers[k] || o.marker;
      const move = (d) => () => set("order", moveKey(keys, o.order, k, d), true);
      const row = h("div", { class: "chart-series-row", draggable: spec.orderable ? "true" : null, dataset: { key: k } },
        spec.orderable ? h("span", { class: "drag-handle", "aria-hidden": "true" }, "⠿") : null,
        h("label", { class: "check grow" }, shown, " ", it.label),
        color, reset, mk,
        spec.orderable ? h("button", { type: "button", class: "small ghost", disabled: i === 0, "aria-label": t("chMoveUp"), onclick: move(-1) }, "↑") : null,
        spec.orderable ? h("button", { type: "button", class: "small ghost", disabled: i === ordered.length - 1, "aria-label": t("chMoveDown"), onclick: move(1) }, "↓") : null);
      if (spec.orderable) {
        row.addEventListener("dragstart", (e) => { dragKey = k; e.dataTransfer.effectAllowed = "move"; row.classList.add("dragging"); });
        row.addEventListener("dragend", () => row.classList.remove("dragging"));
        row.addEventListener("dragover", (e) => { if (dragKey && dragKey !== k) { e.preventDefault(); row.classList.add("drop-target"); } });
        row.addEventListener("dragleave", () => row.classList.remove("drop-target"));
        row.addEventListener("drop", (e) => {
          e.preventDefault();
          row.classList.remove("drop-target");
          if (!dragKey || dragKey === k) return;
          const list = ordered.filter((x) => x !== dragKey);
          list.splice(list.indexOf(k) + (ordered.indexOf(dragKey) < ordered.indexOf(k) ? 1 : 0), 0, dragKey);
          set("order", list, true);
        });
      }
      return row;
    }));
  }

  function fill() {
    const isCmp = kind === "compare";
    const types = (isCmp ? COMPARE_TYPES : KINETICS_TYPES).map((v) => [v, t(`chType_${v}`)]);
    const yManual = o.yMode === "manual";
    controls.replaceChildren(
      h("fieldset", null, h("legend", null, t("chText")),
        field(t("chTitle"), text("title", spec.caption || spec.defaultTitle || "")),
        field(t("chXLabel"), text("xLabel", spec.defaultX || "")),
        field(t("chYLabel"), text("yLabel", spec.defaultY || "")),
        h("div", { class: "fig-row" },
          field(t("chFont"), select("font", Object.keys(FONTS).map((f) => [f, t(`chFont_${f}`)]))),
          field(t("chFontSize"), number("fontSize", { min: 6, max: 32, step: 0.5 })))),
      h("fieldset", null, h("legend", null, t("chChart")),
        field(t("chType"), select("type", types, true)),
        isCmp ? field(t("chErrors"), select("errors", ERROR_KINDS.map((v) => [v, t(`chErr_${v}`)])), o.type === "box" ? t("chBoxHint") : null) : null,
        isCmp ? check("stars", t("chStars")) : null,
        isCmp ? check("nLabels", t("chNLabels")) : null,
        isCmp ? check("techReps", t("chTechReps")) : null,
        check(isCmp ? "plateLine" : "ceiling", t("chPlateLine")),
        isCmp ? null : check("fit", t("chFit")),
        isCmp ? null : check("window", t("chWindow")),
        isCmp ? null : check("markersOn", t("chMarkers")),
        isCmp ? null : check("colorByTime", t("chColorByTime"))),
      h("fieldset", null, h("legend", null, t("chYAxis")),
        field(t("chRange"), select("yMode", [["auto", t("chAuto")], ["manual", t("chManual")]], true)),
        yManual ? h("div", { class: "fig-row" }, field(t("chFrom"), number("yMin")), field(t("chTo"), number("yMax"))) : null,
        check("zero", t("chZero"), { disabled: isCmp && o.type === "bars" }),
        check("log", t("chLog"), { disabled: isCmp && o.type === "bars", rebuild: true }),
        isCmp && o.type === "bars" ? h("small", { class: "muted" }, t("chBarsLinear")) : null,
        h("div", { class: "fig-row" },
          field(t("chTicks"), number("yTicks", { min: 2, max: 12, step: 1 })),
          field(t("chDecimals"), number("decimals", { min: 0, max: 6, step: 1, placeholder: t("chAuto") })))),
      h("fieldset", null, h("legend", null, isCmp ? t("chConditions") : t("chLayers")),
        field(t("chPalette"), select("palette", PALETTE_NAMES.map((p) => [p, t(`chPal_${p}`)]), true)),
        isCmp ? field(t("chMarker"), select("marker", MARKERS.map((m) => [m, t(`chMarker_${m}`)]), true)) : null,
        seriesBox,
        spec.orderable ? h("small", { class: "muted" }, t("chOrderHint")) : null,
        field(t("chLegend"), select("legend", LEGEND_POSITIONS.map((p) => [p, t(`chLegend_${p}`)])))),
      h("fieldset", null, h("legend", null, t("chSize")),
        h("div", { class: "fig-row" },
          field(t("chWidth"), number("width", { min: 160, max: 3000, step: 1, placeholder: t("chAuto") })),
          field(t("chHeight"), number("height", { min: 120, max: 3000, step: 1, placeholder: t("chAuto") }))),
        field(t("chAspect"), select("aspect", Object.keys(ASPECTS).map((a) => [a, a === "free" ? t("chAspectFree") : a]))),
        h("div", { class: "fig-row" },
          field(t("chDpi"), number("dpi", { min: 50, max: 1200, step: 1 })),
          field(t("chBackground"), select("background", [["white", t("figWhite")], ["transparent", t("chTransparent")]]))),
        sizeInfo));
    fillSeries();
  }

  function redraw() {
    try {
      const scene = spec.build(o, { inSvgTitle: true });
      if (!scene) { preview.replaceChildren(h("p", { class: "muted" }, t("chEmpty"))); sizeInfo.textContent = ""; return; }
      preview.innerHTML = sceneToSvg(scene, { background: o.background }).replace(/^<\?xml[^>]*>\s*/, "");
      const svg = preview.querySelector("svg");
      svg.removeAttribute("width"); svg.removeAttribute("height");
      svg.setAttribute("role", "img"); svg.setAttribute("aria-label", t("chPreview"));
      svg.style.maxWidth = `${scene.width * 1.5}px`;
      const px = pngPixels(scene, o.dpi);
      sizeInfo.textContent = t("chSizeInfo", { w: scene.width, h: scene.height, mw: Math.round(scene.width / 96 * 25.4), mh: Math.round(scene.height / 96 * 25.4), pw: px.width, ph: px.height, dpi: o.dpi });
    } catch (e) { showError(e); }
  }

  const act = (k) => () => {
    const scene = k === "csv" || k === "copy" ? null : spec.build(o, { inSvgTitle: true });
    if (scene || k === "csv" || k === "copy") exportChart(k, scene, o, k === "csv" || k === "copy" ? spec.csv(o) : null, base);
  };
  fill();
  redraw();
  const saved = await modal((close) => h("div", { class: "chart-dialog" },
    h("h2", null, t("chEditTitle"), spec.dialogTitle ? h("span", { class: "muted small" }, ` · ${spec.dialogTitle}`) : null),
    spec.editorNote ? h("p", { class: "muted small" }, spec.editorNote) : null,
    h("div", { class: "fig-layout" }, controls, h("div", { class: "fig-preview-wrap chart-preview-wrap" }, preview)),
    h("div", { class: "actions dialog-actions chart-actions" },
      h("button", { type: "button", class: "ghost", onclick: () => { o = normalizeChartOpts(kind, {}); fill(); redraw(); } }, t("chReset")),
      h("span", { class: "grow" }),
      h("button", { type: "button", onclick: act("copy") }, t("chCopyData")),
      h("button", { type: "button", onclick: act("csv") }, "⤓ CSV"),
      h("button", { type: "button", onclick: act("svg") }, "⤓ SVG"),
      h("button", { type: "button", onclick: act("png") }, "⤓ PNG"),
      h("button", { type: "button", onclick: () => close(null) }, t("cancel")),
      h("button", { type: "button", class: "primary", onclick: () => close(o) }, t("save")))));
  clearTimeout(timer);
  if (!saved) return;
  try {
    const isDefault = JSON.stringify(saved) === JSON.stringify(normalizeChartOpts(kind, {}));
    await saveChartOpts(spec.exp, spec.key, isDefault ? null : saved);
    spec.onSaved?.();
  } catch (e) { showError(e); }
}

