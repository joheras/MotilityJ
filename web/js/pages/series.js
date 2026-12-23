// Series page: one plate photographed over time. Overlay of the outlines of every frame registered on the
// plate circle (colour ramp by time) with a time slider; area and equivalent-radius charts; expansion rate,
// lag and time to coverage; frame table with editable times; kinetics export.
import { analyseImages } from "../analyze.js";
import { KINETICS_SERIES, kineticsCsvRows, kineticsScene } from "../chart-kinetics.js";
import { chartBlock } from "../chart-ui.js";
import * as db from "../db.js";
import { fmtNumber, h, s } from "../dom.js";
import { figureDialog } from "../figure-ui.js";
import { t } from "../i18n.js";
import { applyTransform, computeKinetics, orderFrames, plateTransform, rampColor, seriesParams } from "../series.js";
import { applyTimes, downloadKinetics, imagePicker } from "../series-ui.js";
import { confirmDialog, modal, promptDialog, showError, toast } from "../ui.js";
import { classBadge } from "./experiment.js";

const num = (x, d = 2) => (x == null || !Number.isFinite(x) ? t("statNone") : fmtNumber(x, d));

export async function render(view, { expId, seriesId }, ctx) {
  const [exp, series] = await Promise.all([db.getExperiment(expId), db.getSeries(seriesId)]);
  if (!exp || !series || series.experimentId !== expId) {
    view.replaceChildren(h("div", { class: "card empty" }, h("h2", null, t("notFound")), h("a", { href: exp ? `#/e/${expId}` : "#/" }, t("back"))));
    return;
  }
  const urls = new Map(); // image id -> object URL of the stored image
  const thumbUrls = [];
  let current = -1; // index of the frame shown by the slider
  let playTimer = null;
  let showAll = true, showFrameImage = true;

  const urlOf = (img) => {
    if (!urls.has(img.id)) urls.set(img.id, URL.createObjectURL(img.blob));
    return urls.get(img.id);
  };
  const run = (fn) => async (...a) => { try { await fn(...a); } catch (e) { showError(e); } };

  async function draw() {
    stopPlay();
    const all = await db.listImages(expId);
    const frames = orderFrames(all.filter((i) => i.seriesId === series.id));
    const settings = ctx.settings;
    const params = seriesParams(series);
    const kin = computeKinetics(frames, settings, params);
    if (current < 0 || current >= frames.length) current = frames.length - 1;

    const head = h("div", { class: "page-head" },
      h("div", null, h("h1", null, series.name), h("p", { class: "muted" }, t("nFrames", { n: frames.length }), " · ", exp.name)),
      h("div", { class: "actions" },
        h("button", { onclick: () => downloadKinetics([{ series, images: frames }], settings, `${exp.name}-${series.name}`, "xlsx"), disabled: !frames.length }, t("kineticsExcel")),
        h("button", { onclick: () => downloadKinetics([{ series, images: frames }], settings, `${exp.name}-${series.name}`, "csv"), disabled: !frames.length }, t("kineticsCsv")),
        h("button", { onclick: run(() => figureDialog(exp, frames, settings, { series })), disabled: !frames.some((f) => f.result) }, t("figSeriesButton")),
        h("button", { onclick: run(async () => {
          const name = await promptDialog(t("renameSeries"), series.name, { ok: t("rename"), label: t("name") });
          if (name && name !== series.name) { series.name = name; await db.putSeries(series); await draw(); }
        }) }, t("rename")),
        h("button", { class: "danger", onclick: run(async () => {
          if (await confirmDialog(t("deleteSeriesConfirm", { name: series.name }), { ok: t("deleteSeries"), danger: true })) {
            await db.deleteSeries(series.id);
            location.hash = `#/e/${expId}`;
          }
        }) }, t("deleteSeries"))));

    const pending = frames.filter((f) => !f.result);
    const notes = [
      pending.length ? h("p", null, h("button", { class: "primary", onclick: run(async () => {
        const { n, errors } = await analyseImages(pending);
        if (n) toast(t("analysedN", { n }), "ok");
        errors.forEach((e) => toast(e, "error"));
        await draw();
      }) }, "▶ ", t("analysePending", { n: pending.length }))) : null,
      kin.skipped.length ? h("p", { class: "muted small" }, t("framesSkipped", { n: kin.skipped.length })) : null,
    ];

    view.replaceChildren(
      h("div", { class: "crumbs" }, h("a", { href: "#/" }, t("experiments")), " › ", h("a", { href: `#/e/${expId}` }, exp.name), " › ", series.name),
      head, ...notes.filter(Boolean),
      h("div", { class: "series-layout" }, overlayCard(frames, kin), statsCard(kin, params)),
      chartsCard(kin),
      framesCard(frames, kin, all));
  }

  // ---------------------------------------------------------------- overlay
  function overlayCard(frames, kin) {
    const withResult = frames.filter((f) => f.result);
    // Reference: the last frame with a detected plate (its photo is the background).
    const ref = [...frames].reverse().find((f) => f.result?.plate) || frames[frames.length - 1];
    if (!ref) return h("section", { class: "card" }, h("h2", null, t("seriesOverlay")), h("p", { class: "muted" }, t("needTwoFrames")));
    const W = ref.width, H = ref.height;
    const times = frames.map((f) => f.timeH).filter(Number.isFinite);
    const tMin = times.length ? Math.min(...times) : 0, tMax = times.length ? Math.max(...times) : 1;
    const frac = (f, i) => (Number.isFinite(f.timeH) && tMax > tMin ? (f.timeH - tMin) / (tMax - tMin) : frames.length > 1 ? i / (frames.length - 1) : 1);

    const bg = s("image", { href: urlOf(ref), x: 0, y: 0, width: W, height: H, preserveAspectRatio: "none" });
    const frameImg = s("image", { preserveAspectRatio: "none" });
    const layer = s("g");
    const svg = s("svg", { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid meet", style: `aspect-ratio: ${W} / ${H}`, role: "img", "aria-label": t("seriesOverlay") }, bg, frameImg, layer);
    const label = h("div", { class: "frame-label" });
    const warn = h("p", { class: "muted small", hidden: true }, t("notRegistered"));
    const slider = h("input", { type: "range", min: 0, max: Math.max(0, frames.length - 1), step: 1, value: current, "aria-label": t("timeH"),
      oninput: () => { current = Number(slider.value); paint(); } });
    const prev = h("button", { class: "small", "aria-label": t("previous"), onclick: () => step(-1) }, "◀");
    const next = h("button", { class: "small", "aria-label": t("next"), onclick: () => step(1) }, "▶");
    const play = h("button", { class: "small", onclick: () => (playTimer ? stopPlay() : startPlay()) }, t("play"));
    const allBox = h("input", { type: "checkbox", checked: showAll, onchange: () => { showAll = allBox.checked; paint(); } });
    const imgBox = h("input", { type: "checkbox", checked: showFrameImage, onchange: () => { showFrameImage = imgBox.checked; paint(); } });

    function step(d) {
      current = (current + d + frames.length) % frames.length;
      slider.value = current;
      paint();
    }
    function startPlay() {
      play.textContent = t("pause");
      playTimer = setInterval(() => step(1), 700);
    }
    stopPlay = () => { clearInterval(playTimer); playTimer = null; play.textContent = t("play"); };

    function paint() {
      const f = frames[current];
      const tf = plateTransform(f, ref);
      // Photo of the selected frame, registered onto the reference plate.
      if (showFrameImage && f !== ref) {
        frameImg.setAttribute("href", urlOf(f));
        frameImg.setAttribute("width", f.width);
        frameImg.setAttribute("height", f.height);
        frameImg.setAttribute("transform", `matrix(${tf.k} 0 0 ${tf.k} ${tf.tx} ${tf.ty})`);
        frameImg.removeAttribute("display");
      } else frameImg.setAttribute("display", "none");
      warn.hidden = !f.result || tf.registered;
      layer.replaceChildren();
      const u = W / 700; // stroke width in image units for a ~700 px wide view
      frames.forEach((g, i) => {
        if (!g.result || (!showAll && i !== current)) return;
        const color = rampColor(frac(g, i));
        const tg = plateTransform(g, ref);
        const later = i > current;
        const common = { fill: "none", stroke: color, "stroke-width": (i === current ? 3.2 : 1.8) * u, "stroke-linejoin": "round",
          "stroke-opacity": later ? 0.25 : 1, "stroke-dasharray": later ? `${6 * u} ${4 * u}` : null };
        if (g.result.klass === "complete" && ref.result?.plate) {
          const p = ref.result.plate;
          layer.append(s("circle", { cx: p.cx, cy: p.cy, r: p.r, ...common }));
        } else if (g.result.contour?.length) {
          layer.append(s("polygon", { points: applyTransform(g.result.contour, tg).map((q) => q.join(",")).join(" "), ...common }));
        }
      });
      const row = kin.frames.find((r) => r.image === f);
      label.replaceChildren(h("b", null, t("frameN", { i: current + 1, n: frames.length })), " · ",
        Number.isFinite(f.timeH) ? t("hUnit", { v: fmtNumber(f.timeH, 2) }) : t("statNone"), " · ", f.name,
        row ? ` · ${num(row.area)} mm²` : "");
    }
    paint();

    const legend = h("div", { class: "ramp-legend" },
      h("span", null, t("hUnit", { v: fmtNumber(tMin, 1) })),
      h("span", { class: "ramp-bar", style: { background: `linear-gradient(90deg, ${[0, 0.25, 0.5, 0.75, 1].map(rampColor).join(", ")})` } }),
      h("span", null, t("hUnit", { v: fmtNumber(tMax, 1) })));
    return h("section", { class: "card overlay-card" },
      h("h2", null, t("seriesOverlay")),
      h("div", { class: "editor series-editor" }, svg),
      label,
      h("div", { class: "slider-row" }, prev, slider, next, play),
      h("div", { class: "toggles" }, h("label", { class: "check" }, allBox, t("showAllContours")), h("label", { class: "check" }, imgBox, t("showFrameImage")), legend),
      warn,
      h("p", { class: "muted small" }, t("seriesOverlayHint")),
      withResult.length ? null : h("p", { class: "muted small" }, t("needTwoFrames")));
  }
  let stopPlay = () => {};

  // ------------------------------------------------------------------ stats
  function statsCard(kin, params) {
    const field = (key, value, placeholder) => {
      const input = h("input", { type: "number", step: "any", min: 0, value: value ?? "", placeholder,
        onchange: run(async () => {
          const v = input.value.trim() === "" ? null : Number(input.value);
          series.params = { ...seriesParams(series), [key]: Number.isFinite(v) ? v : null };
          await db.putSeries(series);
          await draw();
        }) });
      return input;
    };
    const fit = kin.fit;
    const stat = (label, value, ...details) => h("div", { class: "stat" }, h("span", { class: "muted small" }, label), h("b", null, value),
      details.filter(Boolean).map((d) => h("span", { class: "muted small" }, d)));
    const enough = kin.frames.length >= 2;
    return h("section", { class: "card stats-card" },
      h("h2", null, t("kinetics")),
      enough ? null : h("p", { class: "muted small" }, t("needTwoFrames")),
      h("div", { class: "stats" },
        stat(t("statFitArea"), fit ? `${num(fit.area.slope)} ${t("rateAreaShort")}` : t("statNone"),
          fit ? `${t("r2")} ${num(fit.area.r2, 3)} · n=${fit.n}` : null,
          fit?.area.ciLow != null ? `${t("slopeCi")} ${num(fit.area.ciLow)} – ${num(fit.area.ciHigh)}` : null),
        stat(t("statFitRadius"), fit ? `${num(fit.radius.slope, 3)} ${t("rateRadiusShort")}` : t("statNone"),
          fit ? `${t("r2")} ${num(fit.radius.r2, 3)}` : null,
          fit?.radius.ciLow != null ? `${t("slopeCi")} ${num(fit.radius.ciLow, 3)} – ${num(fit.radius.ciHigh, 3)}` : null),
        stat(t("statMax"), kin.maxRateArea ? `${num(kin.maxRateArea.value)} ${t("rateAreaShort")}` : t("statNone"),
          kin.maxRateArea ? t("between", { a: fmtNumber(kin.maxRateArea.t0, 1), b: fmtNumber(kin.maxRateArea.t1, 1) }) : null,
          kin.maxRateRadius ? `${num(kin.maxRateRadius.value, 3)} ${t("rateRadiusShort")} · ${t("between", { a: fmtNumber(kin.maxRateRadius.t0, 1), b: fmtNumber(kin.maxRateRadius.t1, 1) })}` : null),
        stat(t("statLag"), kin.lagH == null ? t("notCovered") : t("hUnit", { v: num(kin.lagH) }), `${t("inoculumArea")}: ${num(kin.inoculumMm2)}`),
        stat(t("statCoverage"), kin.coverageH == null ? t("notCovered") : t("hUnit", { v: num(kin.coverageH) }),
          kin.firstCompleteH != null ? `${t("complete")}: ${t("hUnit", { v: num(kin.firstCompleteH) })}` : null),
        stat(t("statFinal"), kin.finalAreaMm2 == null ? t("statNone") : `${num(kin.finalAreaMm2)} mm²`, `${num(kin.finalAreaMm2 == null ? null : (100 * kin.finalAreaMm2) / kin.plateAreaMm2, 0)} %`)),
      h("div", { class: "param-grid" },
        h("label", null, `${t("fitWindow")} · ${t("fitFrom")}`, field("fitStartH", params.fitStartH, t("fitAutoLag"))),
        h("label", null, t("fitTo"), field("fitEndH", params.fitEndH, t("auto"))),
        h("label", null, t("lagThreshold"), field("lagThresholdMm2", params.lagThresholdMm2, "10")),
        h("label", null, t("inoculumArea"), field("inoculumMm2", params.inoculumMm2, t("inoculumAuto")))),
      kin.fit?.lagFrames ? h("p", { class: "muted small" }, t("fitLagNote", { n: kin.fit.lagFrames })) : null,
      h("p", { class: "muted small" }, t("statsHelp")));
  }

  // ----------------------------------------------------------------- charts
  function chartsCard(kin) {
    if (kin.frames.length < 1) return h("section", { class: "card" }, h("h2", null, t("kinetics")), h("p", { class: "muted" }, t("needTwoFrames")));
    const fit = kin.fit;
    const markers = [];
    if (kin.lagH != null) markers.push({ key: "lag", x: kin.lagH, label: t("statLag") });
    if (kin.coverageH != null) markers.push({ key: "coverage", x: kin.coverageH, label: t("statCoverage") });
    const common = { frames: kin.frames, window: fit ? [fit.t0, fit.t1] : null, markers };
    return h("section", { class: "card" },
      h("h2", null, t("kinetics")),
      h("div", { class: "charts" },
        kineticsChart("kineticsArea", { ...common, title: t("areaVsTime"), y: (f) => f.area, yMax: kin.plateAreaMm2, fit: fit?.area, ceiling: kin.plateAreaMm2 }, "area_mm2"),
        kineticsChart("kineticsRadius", { ...common, title: t("radiusVsTime"), y: (f) => f.radius, yMax: kin.plateRadiusMm, fit: fit?.radius, ceiling: kin.plateRadiusMm }, "eq_radius_mm")));
  }

  /** A kinetics chart with its toolbar; options shared by the series of the experiment (exp.charts[key]). */
  function kineticsChart(key, input, yName) {
    const layers = KINETICS_SERIES.filter((k) => (k !== "lag" && k !== "coverage") || input.markers.some((m) => m.key === k));
    const layerLabel = { points: t("chFrames"), line: t("chLine"), fit: t("chFitLine"), window: t("chFitWindow"), ceiling: t("plateSize"), lag: t("statLag"), coverage: t("statCoverage") };
    const layerColor = { points: "#0f766e", line: "#5f6b78", fit: "#0f766e", window: "#e0f2ef", ceiling: "#22d3ee", lag: "#c0392b", coverage: "#c0392b" };
    return chartBlock({
      exp, key, caption: input.title, ariaLabel: input.title, defaultX: t("timeH"), dialogTitle: `${series.name} · ${input.title}`,
      series: layers.map((k) => ({ key: k, label: layerLabel[k], color: layerColor[k], marker: k === "points" })), orderable: false,
      editorNote: t("chKineticsNote"), fileBase: `${exp.name}-${series.name}-${key === "kineticsArea" ? "area" : "radius"}`,
      build: (opts, { inSvgTitle }) => kineticsScene(input, opts, { inSvgTitle }),
      csv: () => kineticsCsvRows(input, { yName }),
      maxWidth: (scene, opts) => (opts.width ? scene.width * 1.25 : null),
      onSaved: () => draw(),
    });
  }

  // ----------------------------------------------------------------- frames
  function framesCard(frames, kin, all) {
    const byImage = new Map(kin.frames.map((f) => [f.image, f]));
    const rows = frames.map((img, i) => {
      const k = byImage.get(img);
      const time = h("input", { type: "number", step: "any", class: "time-input", value: Number.isFinite(img.timeH) ? img.timeH : "", "aria-label": t("timeH"),
        onchange: run(async () => {
          const v = time.value.trim() === "" ? null : Number(time.value);
          img.timeH = Number.isFinite(v) ? v : null;
          await db.putImage(img);
          await draw();
        }) });
      const url = URL.createObjectURL(img.thumb || img.blob);
      thumbUrls.push(url);
      return h("tr", { class: i === current ? "current" : null },
        h("td", { class: "num" }, i + 1),
        h("td", null, h("img", { class: "row-thumb", src: url, alt: "", loading: "lazy" })),
        h("td", { class: "file-cell" }, h("a", { href: `#/e/${expId}/i/${img.id}` }, img.name)),
        h("td", { class: "num" }, time),
        h("td", null, classBadge(img.result)),
        h("td", { class: "num" }, k ? fmtNumber(k.area) : ""),
        h("td", { class: "num" }, k ? fmtNumber(k.radius) : ""),
        h("td", { class: "num" }, k?.rateArea != null ? fmtNumber(k.rateArea) : ""),
        h("td", { class: "num" }, k?.rateRadius != null ? fmtNumber(k.rateRadius, 3) : ""),
        h("td", { class: "row-actions" }, h("button", { class: "small ghost danger", title: t("removeFromSeries"), "aria-label": t("removeFromSeries"),
          onclick: run(async () => { img.seriesId = null; await db.putImage(img); await draw(); }) }, "✕")));
    });
    const setTimes = (source) => run(async () => {
      const missing = await applyTimes(frames, source);
      toast(missing ? t("noTimesFound", { n: missing }) : t("timesUpdated"), missing ? "error" : "ok");
      await draw();
    });
    const others = all.filter((i) => i.seriesId !== series.id);
    return h("section", { class: "card" },
      h("div", { class: "section-head" }, h("h2", null, t("frames")),
        h("div", { class: "actions" },
          h("button", { class: "small", onclick: setTimes("name") }, t("setTimesFromNames")),
          h("button", { class: "small", onclick: setTimes("capture") }, t("setTimesFromCapture")),
          h("button", { class: "small", disabled: !others.length, onclick: run(() => addImages(others)) }, "+ ", t("addToSeries")))),
      h("div", { class: "table-wrap" }, h("table", { class: "results frames-table" },
        h("thead", null, h("tr", null, h("th", { class: "num" }, "#"), h("th"), h("th", null, t("colFile")), h("th", { class: "num" }, t("timeH")), h("th", null, t("colClass")),
          h("th", { class: "num" }, t("colArea")), h("th", { class: "num" }, t("eqRadius")), h("th", { class: "num" }, t("rateAreaCol")), h("th", { class: "num" }, t("rateRadiusCol")), h("th"))),
        h("tbody", null, rows))));
  }

  async function addImages(others) {
    const pickUrls = [];
    const seriesById = new Map((await db.listSeries(expId)).map((x) => [x.id, x]));
    const picker = imagePicker(others, seriesById, { urls: pickUrls });
    try {
      const chosen = await modal((close) => h("form", { class: "series-dialog", onsubmit: (e) => { e.preventDefault(); close(picker.selected()); } },
        h("h2", null, t("addToSeriesTitle")), picker.el,
        h("div", { class: "actions dialog-actions" },
          h("button", { type: "button", onclick: () => close(null) }, t("cancel")),
          h("button", { type: "submit", class: "primary" }, t("addToSeries")))));
      if (!chosen?.length) return;
      for (const img of chosen) { img.seriesId = series.id; await db.putImage(img); }
      await draw();
    } finally { pickUrls.forEach(URL.revokeObjectURL); }
  }

  await draw();
  return () => {
    stopPlay();
    urls.forEach(URL.revokeObjectURL);
    thumbUrls.forEach(URL.revokeObjectURL);
  };
}
