// Image review: image with the plate circle and the growth contour; pinch-zoom and pan; class toggle;
// contour editing (brush/erase/push/magic wand and whole-outline operations from region-tools.js,
// drag/insert/delete vertices, freehand redraw, Segment Anything prompts); plate adjustment;
// live area and shape measurements; per-image metadata; undo/redo.
import { analyse } from "../analyze.js";
import { deepMotilityTool } from "../deepmotility/review-tool.js";
import { modeIcon } from "../edit-icons.js";
import * as db from "../db.js";
import { fmtNumber, h, s, setAttrs } from "../dom.js";
import { distToSegment, mmPerPx, polygonArea, simplify, scaleDisagreement, scaleSource } from "../geometry.js";
import { t } from "../i18n.js";
import { MEASURES, measure } from "../measure.js";
import { measureSettings } from "../metadata.js";
import { classifyPhenotype } from "../phenotype.js";
import { reviewPhenotype } from "../phenotype-ui.js";
import { imageMetaFields } from "../metadata-ui.js";
import { qualityBadge, qualityList } from "../quality-ui.js";
import { reviewIsBad, reviewReason } from "../thumbs.js";
import { REGION_MODES, regionTools } from "../region-tools.js";
import { busy, confirmDialog, idle, showError, toast } from "../ui.js";

// Region tools first: they are the quickest way to correct an outline.
const MODES = [...REGION_MODES, "view", "vertices", "draw", "plate", "sam"];
const MODE_KEYS = { brush: "B", erase: "E", push: "P", wand: "W", view: "V" };
let lastMode = "view"; // the tool in use is kept from one image to the next
const sam = () => import("../sam/index.js"); // loaded only when the SAM tool is opened
const clone = (x) => (x == null ? x : JSON.parse(JSON.stringify(x)));

export async function render(view, { expId, imageId }, ctx) {
  const [exp, images] = await Promise.all([db.getExperiment(expId), db.listImages(expId)]);
  const idx = images.findIndex((i) => i.id === imageId);
  if (!exp || idx < 0) {
    view.replaceChildren(h("div", { class: "card empty" }, h("h2", null, t("notFound")), h("a", { href: exp ? `#/e/${expId}` : "#/" }, t("back"))));
    return;
  }
  const img = images[idx];
  const W = img.width, H = img.height;
  const url = URL.createObjectURL(img.blob);
  let result = clone(img.result);
  let mode = "view";
  const undoStack = [], redoStack = [];
  let vb = { x: 0, y: 0, w: W, h: H };
  let draft = null; // freehand points while drawing
  // Segment Anything: prompts of the current outline ({box, points: [[x, y, positive]]}), state of the
  // model for this image (null | "loading" | "ready"), the box being dragged, include/exclude for taps.
  let samPrompts = { box: null, points: [] }, samState = null, samDrag = null, samExclude = false, samSeq = 0;

  // ------------------------------------------------------------------ svg
  const imageEl = s("image", { href: url, x: 0, y: 0, width: W, height: H, preserveAspectRatio: "none" });
  const plateFill = s("circle", { class: "plate-fill" });
  const plateEl = s("circle", { class: "plate-circle", "vector-effect": "non-scaling-stroke" });
  const contourEl = s("polygon", { class: "contour", "vector-effect": "non-scaling-stroke" });
  const draftEl = s("polyline", { class: "draft", "vector-effect": "non-scaling-stroke" });
  const handles = s("g", { class: "handles" });
  const samLayer = s("g", { class: "sam-prompts" });
  const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", style: `aspect-ratio: ${W} / ${H}`, role: "img", "aria-label": img.name },
    imageEl, plateFill, contourEl, plateEl, draftEl, handles, samLayer);

  const zoomIn = h("button", { title: t("zoomIn"), "aria-label": t("zoomIn"), onclick: () => zoomAt(1.6, [vb.x + vb.w / 2, vb.y + vb.h / 2]) }, "+");
  const zoomOut = h("button", { title: t("zoomOut"), "aria-label": t("zoomOut"), onclick: () => zoomAt(1 / 1.6, [vb.x + vb.w / 2, vb.y + vb.h / 2]) }, "−");
  const zoomFit = h("button", { title: t("zoomFit"), "aria-label": t("zoomFit"), onclick: () => setView({ x: 0, y: 0, w: W }) }, "⤢");
  const editor = h("div", { class: "editor" }, svg, h("div", { class: "zoom-buttons" }, zoomIn, zoomOut, zoomFit));

  const unitsPerPx = () => 1 / (svg.getScreenCTM()?.a || 1);
  const toImage = (e) => {
    const m = svg.getScreenCTM();
    if (!m) return [0, 0];
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  };

  const tools = regionTools({ svg, W, H, img, getResult: () => result, unitsPerPx, toImage, snapshot: () => snapshot(),
    setLive: (c) => { ensureResult().contour = c; result.areaPx = polygonArea(c); drawOverlay(); updateArea(); },
    commit: (c, snap = snapshot()) => {
      ensureResult();
      pushUndo(snap);
      result.contour = c;
      if (c.length >= 3) result.klass = "incomplete";
      changed({ contour: true });
    },
    replace: (c) => { result.contour = c; changed({ contour: true }); },
    revert: (snap) => { result = snap; drawOverlay(); updatePanel(); } });
  const TOOL_KINDS = new Set(["brush", "push", "wand"]);

  function setView(v) {
    const w = Math.min(W, Math.max(W / 40, v.w)), hh = (w * H) / W;
    const x = Math.min(Math.max(v.x, 0), W - w), y = Math.min(Math.max(v.y, 0), H - hh);
    vb = { x, y, w, h: hh };
    svg.setAttribute("viewBox", `${x} ${y} ${w} ${hh}`);
    zoomOut.disabled = zoomFit.disabled = w >= W;
    zoomIn.disabled = w <= W / 40 + 1e-9;
    drawOverlay();
  }
  function zoomAt(f, [cx, cy]) {
    const w = Math.min(W, Math.max(W / 40, vb.w / f)), k = w / vb.w;
    setView({ x: cx - (cx - vb.x) * k, y: cy - (cy - vb.y) * k, w });
  }

  function drawOverlay() {
    const u = unitsPerPx();
    const p = result?.plate;
    setAttrs(plateEl, p ? { cx: p.cx, cy: p.cy, r: p.r, display: null } : { display: "none" });
    setAttrs(plateFill, p && result.klass === "complete" ? { cx: p.cx, cy: p.cy, r: p.r, display: null } : { display: "none" });
    const pts = result?.contour || [];
    setAttrs(contourEl, { points: pts.map((q) => q.join(",")).join(" "), display: pts.length ? null : "none", class: result?.klass === "complete" ? "contour dim" : "contour" });
    setAttrs(draftEl, { points: draft ? draft.map((q) => q.join(",")).join(" ") : "", display: draft ? null : "none" });
    handles.replaceChildren();
    samLayer.replaceChildren();
    tools.draw();
    const r = 5 * u;
    if (mode === "sam") {
      const b = samDrag || samPrompts.box;
      if (b) {
        samLayer.append(s("rect", { x: Math.min(b[0], b[2]), y: Math.min(b[1], b[3]), width: Math.abs(b[2] - b[0]), height: Math.abs(b[3] - b[1]),
          class: "sam-box", "vector-effect": "non-scaling-stroke" }));
      }
      for (const [x, y, pos] of samPrompts.points) {
        samLayer.append(s("circle", { cx: x, cy: y, r: r * 1.3, class: pos ? "sam-point" : "sam-point neg", "stroke-width": 1.5 * u }));
      }
    }
    if (mode === "vertices") {
      for (const [x, y] of pts) handles.append(s("circle", { cx: x, cy: y, r, class: "handle", "stroke-width": 1.5 * u }));
    } else if (mode === "plate" && p) {
      handles.append(s("circle", { cx: p.cx, cy: p.cy, r: r * 1.4, class: "handle plate-handle", "stroke-width": 1.5 * u }));
      for (let a = 0; a < 4; a++) {
        handles.append(s("circle", { cx: p.cx + p.r * Math.cos(a * Math.PI / 2), cy: p.cy + p.r * Math.sin(a * Math.PI / 2), r: r * 1.4, class: "handle plate-handle", "stroke-width": 1.5 * u }));
      }
    }
  }

  // ----------------------------------------------------------- edit model
  function ensureResult() {
    if (!result) {
      const r = Math.min(W, H) * 0.45;
      result = { klass: "incomplete", confidence: null, plate: { cx: W / 2, cy: H / 2, r }, contour: [], areaPx: 0, edited: true, analysedAt: null };
    }
    if (!result.plate) result.plate = { cx: W / 2, cy: H / 2, r: Math.min(W, H) * 0.45 };
    return result;
  }
  const snapshot = () => clone(result);
  function pushUndo(snap, prompts = samPrompts) {
    undoStack.push({ result: snap, prompts: clone(prompts) });
    if (undoStack.length > 50) undoStack.shift();
    redoStack.length = 0;
  }
  function changed({ contour = false } = {}) {
    result.edited = true;
    if (contour) result.areaPx = polygonArea(result.contour);
    drawOverlay();
    updatePanel();
    scheduleSave();
  }
  function undo() { step(undoStack, redoStack); }
  function redo() { step(redoStack, undoStack); }
  function step(from, to) {
    if (!from.length) return;
    to.push({ result: snapshot(), prompts: clone(samPrompts) });
    ({ result, prompts: samPrompts } = from.pop());
    samSeq++; // a SAM answer still on its way belongs to the undone state
    drawOverlay();
    updatePanel();
    scheduleSave();
  }

  let saveTimer = null;
  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, 300);
    savedEl.textContent = t("saving");
  }
  async function save() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const mine = { result: clone(result), notes: notesEl.value };
    Object.assign(img, mine);
    try {
      await db.putImage(img); // brings into img what changed elsewhere since it was read
      adopt(mine);
      await db.touchExperiment(expId);
      savedEl.textContent = t("saved");
    } catch (e) { showError(e); }
  }

  // The image may be written by the Drive synchronisation or another tab while it is open here.
  const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  /** Shows what img holds now where the page still shows `shown` (anything edited since then stays). */
  function adopt(shown) {
    let news = false;
    if (!sameJson(img.result, shown.result) && sameJson(result, shown.result)) {
      pushUndo(snapshot());
      result = clone(img.result);
      samSeq++;
      drawOverlay();
      updatePanel();
      news = true;
    }
    if ((img.notes || "") !== (shown.notes || "") && notesEl.value === (shown.notes || "")) { notesEl.value = img.notes || ""; news = true; }
    if (news) toast(t("imageUpdated"));
    return news;
  }
  const offChange = db.onChange(async ({ store, id, deleted, sync }) => {
    if (store !== "images" || id !== imageId || deleted || !sync) return;
    if (saveTimer || gesture) return; // being edited: save() merges
    const shown = { result: clone(result), notes: notesEl.value }, meta = clone(img.meta);
    try { if (!(await db.refreshImage(img))) return; } catch (e) { console.error(e); return; }
    adopt(shown);
    if (!sameJson(meta, img.meta)) { metaBox.replaceChildren(...metaContent()); updateArea(); }
  });

  // ------------------------------------------------------------- pointers
  const pointers = new Map();
  let gesture = null;

  function startGesture(e) {
    const p = toImage(e), u = unitsPerPx();
    const tol = (e.pointerType === "touch" ? 22 : 10) * u;
    const start = { client: [e.clientX, e.clientY], vb: { ...vb }, u };
    const tool = tools.start(e, p, start);
    if (tool) return tool;
    if (mode === "vertices" && result?.contour?.length) {
      const pts = result.contour;
      let best = -1, bd = Infinity;
      pts.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < bd) { bd = d; best = i; } });
      if (bd <= tol) return { kind: "vertex", index: best, snap: snapshot(), ...start };
      let edge = -1, ed = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = distToSegment(p, pts[i], pts[(i + 1) % pts.length]);
        if (d < ed) { ed = d; edge = i; }
      }
      if (ed <= tol) {
        const snap = snapshot();
        pts.splice(edge + 1, 0, p);
        return { kind: "vertex", index: edge + 1, snap, inserted: true, ...start };
      }
    }
    if (mode === "draw") {
      ensureResult();
      draft = [p];
      drawOverlay();
      return { kind: "draw", ...start };
    }
    if (mode === "sam") {
      if (samState !== "ready") return { kind: "pan", ...start };
      return { kind: "sam", from: p, exclude: samExclude || e.altKey || e.shiftKey, ...start };
    }
    if (mode === "plate") {
      const pl = ensureResult().plate;
      const d = Math.hypot(p[0] - pl.cx, p[1] - pl.cy);
      if (Math.abs(d - pl.r) <= tol) return { kind: "radius", snap: snapshot(), ...start };
      if (d < pl.r) return { kind: "move", from: p, plate: { ...pl }, snap: snapshot(), ...start };
    }
    return { kind: "pan", ...start };
  }

  function moveGesture(e) {
    const g = gesture;
    if (g.kind === "pan") {
      setView({ x: g.vb.x - (e.clientX - g.client[0]) * g.u, y: g.vb.y - (e.clientY - g.client[1]) * g.u, w: g.vb.w });
      return;
    }
    const p = toImage(e);
    if (TOOL_KINDS.has(g.kind)) tools.move(g, e, p);
    else if (g.kind === "vertex") {
      result.contour[g.index] = [Math.min(Math.max(p[0], 0), W), Math.min(Math.max(p[1], 0), H)];
      result.areaPx = polygonArea(result.contour);
      g.moved = true;
      drawOverlay();
      updateArea();
    } else if (g.kind === "sam") {
      // A drag longer than a tap's jitter becomes a box.
      if (samDrag || Math.hypot(e.clientX - g.client[0], e.clientY - g.client[1]) > 8) {
        const c = (v, m) => Math.min(Math.max(v, 0), m);
        samDrag = [g.from[0], g.from[1], c(p[0], W), c(p[1], H)];
        drawOverlay();
      }
    } else if (g.kind === "draw") {
      const last = draft[draft.length - 1];
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) >= 2 * g.u) { draft.push(p); drawOverlay(); }
    } else if (g.kind === "radius") {
      const pl = result.plate;
      pl.r = Math.max(10, Math.hypot(p[0] - pl.cx, p[1] - pl.cy));
      g.moved = true;
      drawOverlay();
      updateArea();
    } else if (g.kind === "move") {
      result.plate.cx = g.plate.cx + p[0] - g.from[0];
      result.plate.cy = g.plate.cy + p[1] - g.from[1];
      g.moved = true;
      drawOverlay();
      updateArea();
    }
  }

  function endGesture(commit) {
    const g = gesture;
    gesture = null;
    if (!g) return;
    if (TOOL_KINDS.has(g.kind)) { tools.end(g, commit); return; }
    if (g.kind === "sam") {
      const box = samDrag;
      samDrag = null;
      const prev = samPrompts;
      if (!commit) { drawOverlay(); return; }
      if (box) {
        if (Math.abs(box[2] - box[0]) < 3 * g.u || Math.abs(box[3] - box[1]) < 3 * g.u) { drawOverlay(); return; }
        samPrompts = { box, points: [] }; // a new box starts a new selection
      } else {
        samPrompts = { box: prev.box, points: [...prev.points, [...g.from, !g.exclude]] };
      }
      drawOverlay();
      runSam(prev);
      return;
    }
    if (g.kind === "draw") {
      const pts = draft;
      draft = null;
      if (commit && pts && pts.length >= 3) {
        const poly = simplify(pts, 0.8 * g.u);
        if (poly.length >= 3 && polygonArea(poly) > 4) {
          pushUndo(snapshot());
          result.contour = poly;
          result.klass = "incomplete";
          changed({ contour: true });
          return;
        }
      }
      drawOverlay();
    } else if (g.snap && (g.moved || g.inserted)) {
      if (commit) {
        pushUndo(g.snap);
        // A circle the user moved or resized is theirs: a re-analysis keeps it instead of searching again
        // (js/analyze.js), because the circle sets the scale of every area on this image.
        if (g.kind === "move" || g.kind === "radius") result.plateEdited = true;
        changed({ contour: g.kind === "vertex" });
      } else {
        result = g.snap;
        drawOverlay();
        updatePanel();
      }
    }
  }

  svg.addEventListener("pointerdown", (e) => {
    if (e.button > 2) return;
    try { svg.setPointerCapture(e.pointerId); } catch { /* synthetic or already released pointer */ }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (pointers.size === 1) {
      // The middle and right buttons move the image in every mode (left drags paint with the brushes).
      gesture = e.button > 0 ? { kind: "pan", client: [e.clientX, e.clientY], vb: { ...vb }, u: unitsPerPx() } : startGesture(e);
    } else if (pointers.size === 2) {
      // A second finger turns any gesture into pinch-zoom; a half-done edit is discarded.
      endGesture(false);
      const [a, b] = [...pointers.values()];
      const mid = { clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 };
      gesture = { kind: "pinch", dist: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, anchor: toImage(mid), vb: { ...vb } };
    }
    e.preventDefault();
  });
  svg.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) { if (e.pointerType !== "touch") tools.hover(e); return; }
    pointers.set(e.pointerId, [e.clientX, e.clientY]);
    if (!gesture) return;
    if (gesture.kind === "pinch") {
      if (pointers.size < 2) return;
      const [a, b] = [...pointers.values()];
      const g = gesture;
      const f = Math.hypot(a[0] - b[0], a[1] - b[1]) / g.dist;
      setView({ x: g.vb.x, y: g.vb.y, w: g.vb.w / f });
      const now = toImage({ clientX: (a[0] + b[0]) / 2, clientY: (a[1] + b[1]) / 2 });
      setView({ x: vb.x + g.anchor[0] - now[0], y: vb.y + g.anchor[1] - now[1], w: vb.w });
    } else moveGesture(e);
    if (e.pointerType !== "touch" || gesture?.kind !== "pan") tools.hover(e);
  });
  const up = (e, commit) => {
    if (!pointers.delete(e.pointerId)) return;
    if (gesture?.kind === "pinch") {
      if (pointers.size === 1) { // keep panning with the remaining finger
        const [[x, y]] = [...pointers.values()];
        gesture = { kind: "pan", client: [x, y], vb: { ...vb }, u: unitsPerPx() };
      } else if (!pointers.size) gesture = null;
    } else if (!pointers.size) endGesture(commit);
  };
  svg.addEventListener("pointerleave", () => { if (!pointers.size) tools.leave(); });
  svg.addEventListener("pointerup", (e) => up(e, true));
  svg.addEventListener("pointercancel", (e) => up(e, false));
  svg.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(Math.exp(-e.deltaY * 0.0015), toImage(e)); }, { passive: false });
  svg.addEventListener("dblclick", (e) => {
    if (mode === "vertices" && result?.contour?.length > 3) {
      const p = toImage(e), tol = 10 * unitsPerPx();
      const i = result.contour.findIndex((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) <= tol);
      if (i >= 0) { pushUndo(snapshot()); result.contour.splice(i, 1); changed({ contour: true }); return; }
    }
    if (mode === "view") zoomAt(vb.w < W ? 1 / 2 : 2, toImage(e));
  });
  svg.addEventListener("contextmenu", (e) => e.preventDefault());

  // ---------------------------------------------------------------- panel
  const CLASSES = ["complete", "incomplete", "none"];
  const classBtns = CLASSES.map((k) => h("button", { type: "button", class: `class-${k}`,
    title: k === "none" ? t("noneHint") : null, onclick: () => setClass(k) }, t(k)));
  const areaEl = h("div", { class: "area-value" });
  const measuresEl = h("dl", { class: "measures" });
  const phenotypeEl = h("div");
  const scaleEl = h("div", { class: "muted small" });
  const statusEl = h("div", { class: "small" });
  const savedEl = h("span", { class: "muted small saved" });
  const modeBtns = MODES.map((m) => h("button", { type: "button", "data-mode": m, onclick: () => setMode(m),
    title: MODE_KEYS[m] ? `${t(`mode_${m}`)} (${MODE_KEYS[m]}) · ${t(`mode_${m}_help`)}` : t(`mode_${m}_help`), "aria-keyshortcuts": MODE_KEYS[m] },
  modeIcon(m), h("span", null, t(`mode_${m}`))));
  const modeHelp = h("p", { class: "help" });
  const undoBtn = h("button", { onclick: undo, title: `${t("undo")} (Ctrl+Z)` }, "↶ ", t("undo"));
  const redoBtn = h("button", { onclick: redo, title: `${t("redo")} (Ctrl+Shift+Z)` }, "↷ ", t("redo"));
  const samSignBtns = [false, true].map((ex) => h("button", { type: "button", onclick: () => { samExclude = ex; updatePanel(); } },
    ex ? "− " : "+ ", t(ex ? "samExclude" : "samInclude")));
  const samClearBtn = h("button", { type: "button", onclick: () => { samPrompts = { box: null, points: [] }; samSeq++; drawOverlay(); updatePanel(); } }, t("samClear"));
  const samInfo = h("p", { class: "muted small" });
  const samPanel = h("div", { class: "sam-panel", hidden: true },
    h("div", { class: "tabs", role: "group", "aria-label": t("samPointKind") }, samSignBtns),
    h("div", { class: "btn-row" }, samClearBtn),
    samInfo);
  const notesEl = h("textarea", { rows: 2, placeholder: t("notesPlaceholder"), oninput: () => scheduleSave() });
  notesEl.value = img.notes || "";

  function setClass(k) {
    if (result?.klass === k) return;
    const snap = snapshot();
    ensureResult();
    pushUndo(snap);
    result.klass = k;
    // No growth: there is no region to outline, so the outline is put aside (kept in growthContour, as the
    // analyzers do, so that going back to "incomplete" brings it back) and the area is a real zero.
    if (k === "none") {
      if (result.contour?.length) result.growthContour = result.contour;
      result.contour = [];
      result.areaPx = 0;
    } else if (k === "incomplete" && !result.contour?.length && result.growthContour?.length >= 3) {
      result.contour = result.growthContour;
      result.areaPx = polygonArea(result.contour);
    }
    changed();
  }
  function setMode(m) {
    mode = m;
    if (m !== "sam" && m !== "plate") lastMode = m;
    editor.dataset.mode = m;
    drawOverlay();
    updatePanel();
    if (m === "sam") startSam();
  }

  // ------------------------------------------------------ segment anything
  async function startSam() {
    if (samState) return;
    samState = "loading";
    try {
      const S = await sam();
      if (!S.samSupported()) throw new Error(t("samUnsupported"));
      const info = await S.modelInfo();
      if (!info.cached && !(await confirmDialog(t("samDownloadConfirm", { mb: fmtNumber(info.bytes / 1e6, 0) }), { ok: t("samDownload"), title: t("mode_sam") }))) {
        throw null;
      }
      const label = info.cached ? t("samLoading") : t("samDownloading", { mb: fmtNumber(info.bytes / 1e6, 0) });
      busy(label, info.cached ? null : 0);
      await S.loadModel((f) => busy(label, info.cached ? null : f));
      busy(t("samPreparing"));
      const { ms, backend } = await S.prepare(img.id, img.blob);
      samState = "ready";
      samInfo.textContent = t("samReady", { backend: backend === "webgpu" ? "WebGPU" : "WebAssembly", s: fmtNumber(ms / 1000, 1) });
    } catch (e) {
      samState = null;
      if (e) showError(e);
      if (mode === "sam") setMode("view");
    } finally { idle(); updatePanel(); }
  }

  async function runSam(prev) {
    const seq = ++samSeq;
    const prompts = samPrompts;
    if (!prompts.box && !prompts.points.length) return;
    try {
      const r = await (await sam()).segment(img.id, prompts);
      if (seq !== samSeq) return;
      if (r.contour.length < 3) { toast(t("samEmpty")); return; }
      ensureResult();
      pushUndo(snapshot(), prev);
      result.contour = r.contour;
      result.klass = "incomplete";
      changed({ contour: true });
      samInfo.textContent = t("samDecoded", { ms: Math.round(r.ms), score: Math.round(r.score * 100) });
    } catch (e) { showError(e); }
  }

  const DIGITS = { circularity: 3, coveragePct: 1 };
  function updateArea() {
    const st = measureSettings(img, exp, ctx.settings);
    const m = result ? measure({ ...img, result }, st) : null;
    const area = m?.areaMm2;
    areaEl.replaceChildren(area == null ? "—" : h("span", null, fmtNumber(area), h("small", null, " mm²")));
    const k = result ? mmPerPx({ ...img, result }, st) : null;
    const src = result ? scaleSource({ ...img, result }, st) : null;
    const off = result ? scaleDisagreement({ ...img, result }, st) : null;
    scaleEl.replaceChildren(k == null ? t("noScale")
      : src === "manual" ? t("scaleManual", { k: fmtNumber(k, 4) })
        : src === "file" ? t("scaleFile", { k: fmtNumber(k, 4) })
          : t("scalePlate", { k: fmtNumber(k, 4), d: st.plateDiameterMm }),
      // The file carries its own scale and it disagrees with the plate circle: one of the two is wrong, and
      // the area is out by its square, so say so instead of quietly trusting either.
      off != null && Math.abs(off) > 0.03
        ? h("div", { class: "warn small scale-warn" }, t("scaleDisagrees", { pct: fmtNumber(Math.abs(off) * 100, 1), area: fmtNumber((Math.abs((1 + off) ** 2 - 1)) * 100, 0) }))
        : ""); // not null: replaceChildren would write it out as the text "null"
    measuresEl.replaceChildren(...MEASURES.filter((key) => key !== "areaMm2").flatMap((key) => [
      h("dt", null, t(`m_${key}`)),
      h("dd", null, m?.[key] == null ? "—" : fmtNumber(m[key], DIGITS[key] ?? 2))]));
    phenotypeEl.replaceChildren(reviewPhenotype(classifyPhenotype({ ...img, result }, exp, ctx.settings, images), ctx.settings) || "");
  }
  function updatePanel() {
    classBtns.forEach((b, i) => b.classList.toggle("active", result?.klass === CLASSES[i]));
    modeBtns.forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
    modeHelp.textContent = t(`mode_${mode}_help`);
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
    tools.update(mode);
    samPanel.hidden = mode !== "sam" || samState !== "ready";
    samSignBtns.forEach((b, i) => b.classList.toggle("active", samExclude === (i === 1)));
    samClearBtn.disabled = !samPrompts.box && !samPrompts.points.length;
    statusEl.replaceChildren(!result ? h("span", { class: "badge cat-na" }, t("notAnalysed"))
      : result.edited ? h("span", { class: "auto review" }, t("editedByHand"))
        : h("span", { class: "auto" }, t("automatic"), result.confidence != null ? ` · ${t("confidence")} ${Math.round(result.confidence * 100)}%` : "",
          result.checked ? ` · ✓ ${t("checkedByUser")}` : ""),
      // An unsure automatic result says so and how to resolve it: correct it, or confirm it as it is.
      // Where this measurement comes from: analyzer, its models and the version of the app, hidden in the
      // tooltip so the panel stays short but the number can always be traced.
      result?.analyzer ? h("span", { class: "muted small prov",
        title: [t(`analyzer_${result.analyzer}`), result.analyzerVersion, result.appVersion ? `app ${result.appVersion}` : null,
          result.analysedAt ? new Date(result.analysedAt).toLocaleString() : null].filter(Boolean).join(" · ") },
        ` · ${t(`analyzer_${result.analyzer}`)}`) : null,
      // A doubtful result says what is doubtful about it -- the outline or the class -- and how to resolve it:
      // correct it, or confirm it as it is.
      reviewReason(result) ? h("div", { class: ["warn", "review-unsure", reviewIsBad(result) ? "review-bad" : ""] },
        reviewReason(result) === "class" ? t("reviewUnsure", { pct: Math.round(result.confidence * 100) })
          : reviewIsBad(result) ? t("reviewOutlineBad") : t("reviewOutline"), " ",
        h("button", { class: "small primary", title: t("looksRightHint"), onclick: () => {
          pushUndo(snapshot());
          result.checked = true;
          updatePanel();
          scheduleSave();
        } }, t("looksRight"))) : "",
      // The plate circle was set by hand: say so, because it is what a re-analysis would otherwise take back.
      result?.plateEdited ? h("div", { class: "muted small", title: t("plateKeptHint") }, t("plateKept")) : "");
    navClass.replaceChildren(result ? t(result.klass) : t("pending"));
    updateArea();
  }

  async function reanalyse() {
    if (result?.edited && !(await confirmDialog(t("reanalyseConfirm"), { ok: t("reanalyse") }))) return;
    try {
      busy(t("analysing"), 0);
      const r = await analyse(img, (f, label) => busy(label ? `${t("analysing")} · ${label}` : t("analysing"), f));
      pushUndo(snapshot());
      result = r;
      drawOverlay();
      updatePanel();
      await save();
    } catch (e) { showError(e); } finally { idle(); }
  }

  const go = (j) => { if (j >= 0 && j < images.length) location.hash = `#/e/${expId}/i/${images[j].id}`; };
  const prevBtn = h("button", { onclick: () => go(idx - 1), disabled: idx === 0, "aria-label": t("previous") }, "‹ ", h("span", { class: "nav-wide" }, t("previous")));
  const nextBtn = h("button", { class: "primary", onclick: () => go(idx + 1), disabled: idx === images.length - 1, "aria-label": t("next") }, h("span", { class: "nav-wide" }, t("next")), " ›");
  const navClass = h("b");
  const nav = h("div", { class: "nav" }, prevBtn,
    h("span", { class: "nav-info" }, `${idx + 1}/${images.length}`, h("span", { class: "nav-narrow" }, " · ", navClass)),
    nextBtn);

  const dm = deepMotilityTool({ img, svg, settings: ctx.settings, getResult: () => result,
    apply: (r) => { pushUndo(snapshot()); result = r; drawOverlay(); updatePanel(); scheduleSave(); } });

  const metaContent = () => [h("summary", null, h("h3", null, t("imageMetadata"))),
    imageMetaFields(img, exp, ctx.settings, (key, v) => { img.meta = { ...img.meta, [key]: v }; updateArea(); scheduleSave(); })];
  const metaBox = h("details", { class: "meta-box", open: true }, metaContent());

  const panel = h("div", { class: "panel" },
    h("div", { class: "section-head" }, h("h2", { class: "file-title", title: img.name }, img.name), savedEl),
    statusEl,
    img.quality?.items?.length ? h("details", { class: "quality-box", open: img.quality.level === "bad" },
      h("summary", { class: "small" }, qualityBadge(img.quality), " ", t("qualityWarnN", { n: img.quality.items.length })),
      qualityList(img.quality)) : null,
    h("div", { class: "tabs class-tabs", role: "group", "aria-label": t("colClass") }, classBtns),
    h("div", { class: "area-box" }, h("div", { class: "muted small" }, t("growthArea")), areaEl, scaleEl,
      h("details", { class: "measures-box", open: true }, h("summary", { class: "small" }, t("measurements")), measuresEl), phenotypeEl),
    h("h3", null, t("edit")),
    h("div", { class: "mode-grid mode-grid-main", role: "group", "aria-label": t("editCorrect") }, modeBtns.slice(0, REGION_MODES.length)),
    h("div", { class: "mode-grid", role: "group", "aria-label": t("editOther") }, modeBtns.slice(REGION_MODES.length)),
    modeHelp,
    tools.panel,
    samPanel,
    h("div", { class: "btn-row" }, undoBtn, redoBtn, h("button", { onclick: reanalyse }, "⟳ ", result ? t("reanalyse") : t("analyse"))),
    dm.element,
    h("label", null, t("colNotes"), notesEl),
    metaBox,
    nav);

  const legend = h("div", { class: "legend" },
    h("span", null, h("i", { class: "lg-plate" }), t("legendPlate")),
    h("span", null, h("i", { class: "lg-growth" }), t("legendGrowth")));

  view.classList.add("wizard", "review");
  view.replaceChildren(
    h("div", { class: "crumbs" }, h("a", { href: "#/" }, t("experiments")), " › ", h("a", { href: `#/e/${expId}` }, exp.name), " › ", img.name),
    h("div", { class: "step-layout" }, h("div", { class: "editor-col" }, editor, legend), panel));

  const onKey = (e) => {
    if (e.target.closest?.("input:not([type=range]), textarea, select")) return;
    const k = e.key.toLowerCase(), byKey = Object.keys(MODE_KEYS).find((m) => MODE_KEYS[m].toLowerCase() === k);
    if ((e.ctrlKey || e.metaKey) && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); redo(); }
    else if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); undo(); }
    else if (e.key === "ArrowLeft" && e.altKey) go(idx - 1);
    else if (e.key === "ArrowRight" && e.altKey) go(idx + 1);
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (tools.key(e)) e.preventDefault();
    else if (byKey && !e.shiftKey) setMode(byKey);
    else if (e.key === "Escape" && mode === "sam") samClearBtn.click();
  };
  document.addEventListener("keydown", onKey);
  const onResize = () => drawOverlay();
  window.addEventListener("resize", onResize);

  setMode(lastMode);
  setView(vb);
  requestAnimationFrame(drawOverlay); // handle sizes need the laid-out svg
  if (!result) toast(t("notAnalysedHint"));

  return () => {
    offChange();
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("resize", onResize);
    if (saveTimer) save();
    URL.revokeObjectURL(url);
    dm.destroy();
    tools.destroy();
  };
}
