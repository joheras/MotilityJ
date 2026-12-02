// Region tools of the review page: Brush (paint growth), Erase, Push (drag the edge locally), Magic wand
// (click a region of similar intensity) and the one-click outline operations Smooth, Grow, Shrink and
// Fill gaps. The geometry is in mask-edit.js; this module draws the previews and handles the gestures.
//
// regionTools(hooks) -> { modes, layer, panel, start, move, end, hover, leave, draw, update, key, destroy }
// hooks: { svg, W, H, img, getResult(), unitsPerPx(), toImage(e),
//          setLive(contour)  -- show a contour while dragging (no undo, no save),
//          commit(contour, snap?) -- one undo step (snap = state before a live drag), klass incomplete, save,
//          replace(contour)  -- change the last committed contour in place (no new undo step),
//          revert(snap), snapshot() }
import { fmtNumber, h, s, setAttrs } from "./dom.js";
import { t } from "./i18n.js";
import { blobToImageData } from "./images.js";
import {
  boxBlur3, cleanContour, magicWand, maskToContour, offsetContour, polygonEdit, pushContour, simplifyClosed,
  smoothContour, strokeEdit,
} from "./mask-edit.js";
import { busy, idle, showError, toast } from "./ui.js";

export const REGION_MODES = ["brush", "erase", "push", "wand"];
const SIZE_KEY = "motilityj.brushSize", TOL_KEY = "motilityj.wandTolerance", AMOUNT_KEY = "motilityj.outlineAmount";
const store = {
  get(k, d) { try { const v = Number(localStorage.getItem(k)); return v > 0 ? v : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, String(v)); } catch { /* storage blocked: keep it for this page */ } },
};
const SIZE_MIN = 6, SIZE_MAX = 240;
const WAND_SIDE = 1000; // the magic wand works on the image downscaled to at most this many pixels a side

export function regionTools(hk) {
  const { svg, W, H } = hk;
  let size = store.get(SIZE_KEY, 40); // brush diameter in screen pixels: zoom in for a finer brush
  let tolerance = store.get(TOL_KEY, 18);
  let amount = store.get(AMOUNT_KEY, 5);
  let mode = null, hoverAt = null, lastWand = null, wandImage = null;

  // ------------------------------------------------------------------ svg layer
  const preview = s("polyline", { class: "brush-stroke", "stroke-linecap": "round", "stroke-linejoin": "round", fill: "none", display: "none" });
  const cursor = s("circle", { class: "brush-cursor", "vector-effect": "non-scaling-stroke", display: "none" });
  const layer = s("g", { class: "region-layer", "pointer-events": "none" }, preview, cursor);
  svg.append(layer);

  const radius = () => (size / 2) * hk.unitsPerPx(); // image pixels
  const gridOpts = () => ({ minScale: Math.min(1, 1.5 / hk.unitsPerPx()) });
  const contour = () => hk.getResult()?.contour || [];

  function draw() {
    const show = hoverAt && (mode === "brush" || mode === "erase" || mode === "push");
    setAttrs(cursor, show ? { cx: hoverAt[0], cy: hoverAt[1], r: radius(), display: null, class: `brush-cursor ${mode}` } : { display: "none" });
  }
  function hover(e) {
    if (!REGION_MODES.includes(mode)) return;
    hoverAt = hk.toImage(e);
    draw();
  }
  function leave() { hoverAt = null; draw(); }

  // ------------------------------------------------------------------ gestures
  function start(e, p, base) {
    if (!REGION_MODES.includes(mode)) return null;
    const invert = e.altKey || e.shiftKey;
    hoverAt = p;
    if (mode === "brush" || mode === "erase") {
      const add = (mode === "brush") !== invert, r = radius();
      setAttrs(preview, { points: `${p[0]},${p[1]}`, "stroke-width": 2 * r, class: `brush-stroke ${add ? "add" : "erase"}`, display: null });
      draw();
      return { ...base, kind: "brush", add, r, stroke: [p] };
    }
    if (mode === "push") {
      if (contour().length < 3) { toast(t("regionNothingToPush")); return null; }
      draw();
      return { ...base, kind: "push", r: radius(), last: p, snap: hk.snapshot(), pts: contour().map((q) => q.slice()) };
    }
    return { ...base, kind: "wand", at: p, add: !invert };
  }

  function move(g, e, p) {
    hoverAt = p;
    if (g.kind === "brush") {
      const q = g.stroke[g.stroke.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) >= Math.max(0.5, g.r / 4)) {
        g.stroke.push(p);
        preview.setAttribute("points", preview.getAttribute("points") + ` ${p[0]},${p[1]}`);
      }
    } else if (g.kind === "push") {
      const d = [p[0] - g.last[0], p[1] - g.last[1]];
      if (Math.hypot(d[0], d[1]) < 0.25) return;
      // Long jumps are split so that the falloff moves the edge smoothly.
      const n = Math.ceil(Math.hypot(d[0], d[1]) / (g.r / 3));
      for (let k = 0; k < n; k++) g.pts = pushContour(g.pts, [g.last[0] + (d[0] * k) / n, g.last[1] + (d[1] * k) / n], [d[0] / n, d[1] / n], g.r);
      g.last = p;
      g.moved = true;
      hk.setLive(g.pts);
    } else if (g.kind === "wand" && Math.hypot(e.clientX - g.client[0], e.clientY - g.client[1]) > 8) {
      Object.assign(g, { kind: "pan" }); // a drag in wand mode moves the view; review.js pans "pan" gestures
    }
    draw();
  }

  function end(g, commit) {
    if (g.kind === "brush") {
      setAttrs(preview, { display: "none", points: "" });
      if (!commit) return;
      const before = contour();
      const r = strokeEdit(before, g.stroke, g.r, g.add, W, H, gridOpts());
      if (sameContour(before, r.contour)) return;
      hk.commit(r.contour);
      if (r.kept < 0.995) toast(t("regionKeptLargest"));
    } else if (g.kind === "push") {
      if (!g.moved) return;
      if (!commit) { hk.revert(g.snap); return; }
      const out = cleanContour(simplifyClosed(g.pts, 0.2).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]), W, H);
      if (out.length < 3) { hk.revert(g.snap); return; }
      hk.commit(out, g.snap);
    } else if (g.kind === "wand" && commit) {
      runWand(g.at, g.add);
    }
  }
  const sameContour = (a, b) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

  // ------------------------------------------------------------------ magic wand
  async function wandGray() {
    if (wandImage) return wandImage;
    const id = await blobToImageData(hk.img.blob);
    const f = Math.max(1, Math.ceil(Math.max(id.width, id.height) / WAND_SIDE));
    const w = Math.ceil(id.width / f), hh = Math.ceil(id.height / f), sum = new Float32Array(w * hh), cnt = new Float32Array(w * hh);
    const d = id.data;
    for (let y = 0; y < id.height; y++) {
      const row = ((y / f) | 0) * w;
      for (let x = 0; x < id.width; x++) {
        const i = (y * id.width + x) * 4, j = row + ((x / f) | 0);
        sum[j] += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        cnt[j]++;
      }
    }
    for (let j = 0; j < sum.length; j++) sum[j] /= cnt[j] || 1;
    // grid cells of f × f image pixels (the stored image is W × H: id has the same size)
    wandImage = { gray: boxBlur3(sum, w, hh), grid: { x0: 0, y0: 0, s: 1 / f, w, h: hh } };
    return wandImage;
  }

  async function wandContour(at, tol) {
    const { gray, grid } = await wandGray();
    const plate = hk.getResult()?.plate;
    let allowed = null;
    if (plate) {
      allowed = new Uint8Array(grid.w * grid.h);
      const r2 = (plate.r * 0.99) ** 2;
      for (let j = 0; j < grid.h; j++) {
        for (let i = 0; i < grid.w; i++) {
          const x = (i + 0.5) / grid.s, y = (j + 0.5) / grid.s;
          if ((x - plate.cx) ** 2 + (y - plate.cy) ** 2 <= r2) allowed[j * grid.w + i] = 1;
        }
      }
    }
    const seed = [at[0] * grid.s - 0.5, at[1] * grid.s - 0.5];
    return maskToContour(grid, magicWand(gray, grid.w, grid.h, seed, tol, allowed)).contour;
  }

  async function runWand(at, add, again = false) {
    try {
      if (!wandImage) busy(t("regionWandPreparing"));
      const region = await wandContour(at, tolerance);
      idle();
      if (region.length < 3) { if (!again) toast(t("regionWandEmpty")); return; }
      const base = again ? lastWand.base : contour();
      const out = polygonEdit(base, region, add, W, H, gridOpts()).contour;
      if (again) hk.replace(out);
      else if (!sameContour(base, out)) hk.commit(out);
      else return;
      lastWand = { at, add, base, result: hk.getResult()?.contour };
      update();
    } catch (e) { idle(); showError(e); }
  }

  // ------------------------------------------------------------------ panel
  const sizeOut = h("output", { class: "small muted" });
  const sizeInput = h("input", { type: "range", min: SIZE_MIN, max: SIZE_MAX, value: size, "aria-label": t("regionBrushSize"),
    oninput: () => setSize(Number(sizeInput.value)) });
  const sizeRow = h("label", { class: "region-row" }, h("span", null, t("regionBrushSize")), h("div", { class: "slider-row" }, sizeInput, sizeOut));
  const tolOut = h("output", { class: "small muted" });
  const tolInput = h("input", { type: "range", min: 1, max: 100, value: tolerance, "aria-label": t("regionWandTolerance"),
    oninput: () => { tolerance = Number(tolInput.value); tolOut.textContent = tolerance; },
    onchange: () => {
      store.set(TOL_KEY, tolerance);
      // Changing the tolerance right after a click redoes that selection instead of adding another step.
      if (lastWand && lastWand.result === hk.getResult()?.contour) runWand(lastWand.at, lastWand.add, true);
    } });
  const tolRow = h("label", { class: "region-row" }, h("span", null, t("regionWandTolerance")), h("div", { class: "slider-row" }, tolInput, tolOut));
  const amountInput = h("input", { type: "number", min: 1, max: 200, step: 1, value: amount, class: "region-amount", "aria-label": t("regionAmount"),
    onchange: () => { amount = Math.max(1, Math.min(200, Number(amountInput.value) || 5)); amountInput.value = amount; store.set(AMOUNT_KEY, amount); } });
  const op = (key, icon, fn) => h("button", { type: "button", title: t(`${key}Hint`), onclick: () => apply(fn) }, icon, " ", t(key));
  const opBtns = [
    op("regionSmooth", "≈", (c) => smoothContour(c, amount)),
    op("regionGrow", "⊕", (c) => offsetContour(c, amount, W, H)),
    op("regionShrink", "⊖", (c) => offsetContour(c, -amount, W, H)),
    op("regionFillGaps", "◌", (c) => offsetContour(c, amount, W, H, { close: true })),
  ];
  const opsRow = h("div", { class: "region-ops" },
    h("div", { class: "region-ops-head small" }, h("span", null, t("regionOutline")),
      h("label", { class: "region-amount-label" }, t("regionBy"), " ", amountInput, " px")),
    h("div", { class: "region-op-btns" }, opBtns));
  const panel = h("div", { class: "region-panel" }, sizeRow, tolRow, opsRow);

  function apply(fn) {
    const c = contour();
    if (c.length < 3) return;
    const out = fn(c);
    if (out.length < 3) { toast(t("regionWouldVanish")); return; }
    if (!sameContour(c, out)) hk.commit(out);
  }

  function setSize(v) {
    size = Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, v)));
    sizeInput.value = size;
    store.set(SIZE_KEY, size);
    update();
    draw();
  }

  function update(m = mode) {
    mode = m;
    sizeRow.hidden = !["brush", "erase", "push"].includes(mode);
    tolRow.hidden = mode !== "wand";
    sizeOut.textContent = t("regionSizePx", { px: size, img: fmtNumber(2 * radius(), 0) });
    tolOut.textContent = tolerance;
    const has = contour().length >= 3;
    opBtns.forEach((b) => { b.disabled = !has; });
    if (!REGION_MODES.includes(mode)) leave();
    draw();
  }

  function key(e) {
    if (!["brush", "erase", "push"].includes(mode)) return false;
    if (e.key === "[") { setSize(size / 1.25); return true; }
    if (e.key === "]") { setSize(size * 1.25); return true; }
    return false;
  }

  return { modes: REGION_MODES, layer, panel, start, move, end, hover, leave, draw, update, key, destroy() { wandImage = null; } };
}
