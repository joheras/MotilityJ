// "Comparison vs control" card of the experiment page: settings (measure, pairing, group fields, reference
// control), warnings, one table and one dot plot per family (conditions compared with one control).
import * as db from "./db.js";
import { fmtNumber, h } from "./dom.js";
import { COMPARE_MEASURES, GROUP_FIELDS, PAIRINGS, REFERENCES, TESTS, buildComparison, compareSettings } from "./compare.js";
import { compareCsvRows, compareScene, familyRows, rowKey, rowLabel, unitOf } from "./chart-compare.js";
import { chartOpts } from "./chart.js";
import { chartBlock } from "./chart-ui.js";
import { comparisonTable, csvBlob, download, safeFileName } from "./export.js";
import { t } from "./i18n.js";
import { effectiveMeta, fieldDef } from "./metadata.js";
import { fieldLabel, formatMeta } from "./metadata-ui.js";
import { showError } from "./ui.js";

const fmtP = (p) => (p == null || !Number.isFinite(p) ? "—" : p < 1e-4 ? "< 0.0001" : fmtNumber(p, p < 0.001 ? 4 : 3));

export { rowLabel };

/** "Strain: PAO1 · Incubation time: 24 h" (unset fields left out), or "" when no group field is set. */
function groupLabel(groupBy, vals) {
  if (!vals) return "";
  return groupBy.map((f, i) => {
    if (vals[i] == null) return null;
    const def = fieldDef(f);
    return `${fieldLabel(def)}: ${formatMeta(f, vals[i])}${def.unit && def.unit !== "%" ? ` ${def.unit}` : def.unit || ""}`;
  }).filter(Boolean).join(" · ");
}


/** Effective plate diameter of the experiment (most frequent among the images). */
function plateDiameter(images, exp, settings) {
  const counts = new Map();
  for (const img of images) {
    const d = effectiveMeta(img, exp, settings).plateDiameterMm;
    if (d > 0) counts.set(d, (counts.get(d) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? settings.plateDiameterMm;
}

/** The dot plot of a family with its toolbar (Edit chart, Export); options shared by every family (exp.charts.compare). */
function plot(family, cs, plateSize, { exp, title, colorIndex, series, onSaved }) {
  const ctx = { measure: cs.measure, plateSize, title, colorIndex };
  return chartBlock({
    exp, key: "compare", className: "cmp-chart", caption: "", defaultTitle: title, ariaLabel: `${t("comparison")} ${title || ""}`,
    defaultY: t(`cmp_${cs.measure}`), dialogTitle: title, series, orderable: true, editorNote: t("chCompareNote"),
    fileBase: `${exp.name}-comparison${title ? `-${title}` : ""}`,
    build: (opts, { inSvgTitle }) => compareScene(family, opts, { ...ctx, inSvgTitle }),
    csv: (opts) => compareCsvRows(family, opts, { measure: cs.measure, group: title || "" }),
    maxWidth: (scene) => Math.max(scene.width, 320) * 1.25,
    onSaved,
  });
}

function table(family, cs, showGroup) {
  const u = unitOf(cs.measure);
  const tr = (r) => h("tr", { class: r.isControl ? "cmp-control" : null },
    showGroup ? h("td", null, r.isControl ? t("allImages") : groupLabel(cs.groupBy, r.groupVals)) : null,
    h("td", null, h("b", null, rowLabel(r)), r.isControl ? h("span", { class: "tag cmp-tag" }, t("reference")) : null),
    h("td", null, t(`role_${r.role}`)),
    h("td", { class: "num", title: t("nTitle") }, r.n < 3 && r.nPlates ? h("span", { class: "cmp-low", title: t("lowNHint") }, "⚠ ") : null, r.n,
      r.nPlates !== r.n ? h("small", { class: "muted" }, ` (${r.nPlates})`) : null,
      r.nComplete ? h("small", { class: "cmp-complete", title: t("completeHint") }, ` ▣${r.nComplete}`) : null),
    h("td", { class: "num", title: r.censored ? t("warnCensored", { c: rowLabel(r) }) : null },
      r.mean == null ? "—" : `${r.censored ? "≥ " : ""}${fmtNumber(r.mean, 2)}${r.sd != null ? ` ± ${fmtNumber(r.sd, 2)}` : ""}`),
    h("td", { class: "num muted" }, r.ciLow == null ? "—" : `${fmtNumber(r.ciLow, 2)} – ${fmtNumber(r.ciHigh, 2)}`),
    h("td", { class: "num" }, r.isControl ? "0" : r.inhibitionPct == null ? "—" : `${fmtNumber(r.inhibitionPct, 1)}${r.inhibitionSd != null ? ` ± ${fmtNumber(r.inhibitionSd, 1)}` : ""}`),
    h("td", { class: "num", title: r.p != null ? `${t("pRaw")}: ${fmtP(r.p)} · t = ${fmtNumber(r.t, 3)}, df = ${fmtNumber(r.df, 2)}${r.test === "paired" ? ` · ${t("pairedLabel")}, n = ${r.nPairs}` : ""}` : r.noTest ? t(`noTest_${r.noTest}`) : null },
      r.isControl ? "" : r.p == null && r.noTest ? h("span", { class: "cmp-notest", title: t(`noTest_${r.noTest}`) }, "— ⚠") : fmtP(r.pAdj)),
    h("td", { class: ["cmp-sig", r.stars && r.stars !== "ns" ? "sig" : null] }, r.stars));
  return h("div", { class: "table-wrap" }, h("table", { class: "results cmp-table" },
    h("thead", null, h("tr", null, showGroup ? h("th", null, t("group")) : null, h("th", null, t("meta_condition")), h("th", null, t("meta_role")),
      h("th", { class: "num", title: t("nTitle") }, t("nBio")), h("th", { class: "num" }, `${t("meanSd")} (${u})`), h("th", { class: "num" }, t("ci95")),
      h("th", { class: "num", title: t("inhibitionHint") }, t("inhibitionSd")), h("th", { class: "num", title: t("pHolmHint") }, t("pHolm")), h("th"))),
    h("tbody", null, [family.control, ...family.rows].filter(Boolean).map(tr))));
}

function warningList(cmp) {
  const cs = cmp.settings, items = [];
  const named = (r) => (r.role === "sample" || !r.condition ? rowLabel(r) : `${rowLabel(r)}, ${t(`role_${r.role}`).toLowerCase()}`);
  const low = cmp.warnings.filter((w) => w.code === "lowN").map((w) => `${named(w.row)} (n = ${w.row.n})`);
  for (const w of cmp.warnings) {
    if (w.code === "noControl") items.push(t("warnNoControl", { g: groupLabel(cs.groupBy, w.groupVals) || t("allImages") }));
    if (w.code === "pooledControls") items.push(t("warnPooled", { g: groupLabel(cs.groupBy, w.groupVals) || t("allImages"), c: w.conditions.map((c) => c ?? "—").join(", ") }));
    if (w.code === "complete") items.push(t("warnComplete", { n: w.n }));
    if (w.code === "bioMissing") items.push(t("warnBioMissing", { c: named(w.row) }));
    if (w.code === "bioNone") items.push(t("warnBioNone", { c: named(w.row) }));
    if (w.code === "noTest") items.push(t("warnNoTest", { c: named(w.row), why: t(`noTest_${w.reason}`) }));
    if (w.code === "censored") items.push(t("warnCensored", { c: named(w.row) }));
    if (w.code === "pending") items.push(t("warnPending", { n: w.n }));
    if (w.code === "excluded") items.push(t("warnExcluded", { n: w.n }));
    if (w.code === "series") items.push(t("warnSeries", { n: w.n }));
    if (w.code === "scaleSpread") items.push(t("warnScaleSpread", { pct: fmtNumber(w.spread * 100, 0), area: fmtNumber(w.areaSpread * 100, 0) }));
    if (w.code === "mixedAnalyzer") items.push(t("warnMixedAnalyzer", { list: w.analyzers.map((a) => t(`analyzer_${a}`)).join(", ") }));
  }
  if (low.length) items.unshift(t("warnLowN", { list: low.join(", ") }));
  return items.length ? h("div", { class: "warn cmp-warn", role: "note" }, h("ul", null, items.map((x) => h("li", null, x)))) : null;
}

function settingsForm(exp, cs, save) {
  const sel = (key, options, label, hint = null) => h("label", { title: hint }, label,
    h("select", { onchange: (e) => save({ ...cs, [key]: e.target.value }) },
      options.map((o) => h("option", { value: o, selected: cs[key] === o }, t(`cmp_${key}_${o}`)))));
  const groupBoxes = GROUP_FIELDS.map((f) => h("label", { class: "check" },
    h("input", { type: "checkbox", checked: cs.groupBy.includes(f),
      onchange: (e) => save({ ...cs, groupBy: e.target.checked ? [...cs.groupBy, f] : cs.groupBy.filter((x) => x !== f) }) }),
    fieldLabel(fieldDef(f))));
  return h("div", { class: "cmp-settings" },
    h("div", { class: "cmp-selects" },
      h("label", null, t("cmpMeasure"), h("select", { onchange: (e) => save({ ...cs, measure: e.target.value }) },
        COMPARE_MEASURES.map((o) => h("option", { value: o, selected: cs.measure === o }, t(`cmp_${o}`))))),
      sel("pairing", PAIRINGS, t("cmpPairing")),
      sel("reference", REFERENCES, t("cmpReference")),
      sel("test", TESTS, t("cmpTest"), t("cmpTestHint"))),
    h("fieldset", { class: "cmp-groupby" }, h("legend", null, cs.pairing === "group" ? t("cmpGroupBy") : t("cmpGroupRows")), groupBoxes));
}

/** The card. Re-renders itself when its settings change (saved in exp.compare). */
export function comparisonCard(exp, images, settings) {
  const cs = compareSettings(exp);
  const cmp = buildComparison(images, exp, settings);
  let card;
  const save = async (next) => {
    exp.compare = next;
    exp.updated = Date.now();
    try { await db.putExperiment(exp); } catch (e) { showError(e); }
    const fresh = comparisonCard(exp, images, settings);
    fresh.open = true;
    card.replaceWith(fresh);
  };
  const d = plateDiameter(images, exp, settings);
  const plateSize = cs.measure === "areaMm2" ? Math.PI * (d / 2) ** 2 : d;
  const showGroup = cs.pairing === "global" && cs.groupBy.length > 0;
  // Conditions of every family (keys shared across families, so colours and order match between plots).
  const shownFamilies = cmp.families.filter((f) => f.control || f.rows.some((r) => r.nPlates));
  const chartSeries = [];
  for (const f of shownFamilies) for (const r of familyRows(f)) {
    if (!chartSeries.some((x) => x.key === rowKey(r))) chartSeries.push({ key: rowKey(r), label: `${rowLabel(r)}${r.role !== "sample" && r.condition ? ` (${t(`role_${r.role}`).toLowerCase()})` : ""}`, control: r.role !== "sample", marker: true });
  }
  const colorIndex = chartSeries.map((x) => x.key);
  const redraw = () => {
    const fresh = comparisonCard(exp, images, settings);
    fresh.open = true;
    card.replaceWith(fresh);
  };
  const families = cmp.nControls ? shownFamilies.map((f) => {
    const title = cs.pairing === "global" ? t("allImages") : groupLabel(cs.groupBy, f.groupVals) || t("allImages");
    return h("div", { class: "cmp-family" },
      h("h3", null, title),
      h("p", { class: "muted small" }, f.anova
        ? t("anovaLine", { F: fmtNumber(f.anova.F, 2), d1: f.anova.df1, d2: f.anova.df2, p: fmtP(f.anova.p) })
        : f.control ? t("anovaNa") : ""),
      table(f, cs, showGroup),
      plot(f, cs, plateSize, { exp, title, colorIndex, series: chartSeries, onSaved: redraw }));
  }) : [];

  const csv = () => {
    const rows = comparisonTable(images, exp, settings);
    if (rows) download(csvBlob(rows), `${safeFileName(exp.name)}-comparison.csv`);
  };
  card = h("details", { class: "card compare-card", open: cmp.nControls > 0 },
    h("summary", null, h("h2", null, t("comparison")),
      h("span", { class: "muted small" }, cmp.nControls ? t("cmpSummary", { n: cmp.nControls, m: t(`cmp_${cs.measure}`) }) : t("cmpNoControls"))),
    h("p", { class: "muted small" }, t("cmpLead"), " ", h("a", { href: "#/help/compare" }, t("cmpHowComputed"))),
    settingsForm(exp, cs, save),
    cmp.nControls ? warningList(cmp) : h("p", { class: "cmp-empty" }, t("cmpHowToMark")),
    families,
    // The note follows the chart options (type and error bars chosen in Edit chart).
    cmp.nControls ? h("p", { class: "muted small" }, t("cmpReplicatesNote", { shape: (() => {
      const o = chartOpts(exp, "compare");
      return t(`cmpShape_${o.type}`, { err: t(`cmpErrNote_${o.errors}`) });
    })() })) : null,
    cmp.nControls ? h("div", { class: "actions" }, h("button", { class: "small", onclick: csv }, "⤓ ", t("exportComparisonCsv"))) : null);
  return card;
}
