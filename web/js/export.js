// Results export (CSV, Excel) and backup/restore of experiments (.motilityj.json).
import * as db from "./db.js";
import { rowContext, tableRows, tidyRows } from "./columns.js";
import { buildComparison, comparisonRows } from "./compare.js";
import { t } from "./i18n.js";
import { fieldDef, normalizeExperiment, normalizeImage } from "./metadata.js";
import { experimentTemplate, groupImages, groupSummaryRows, groupingOf } from "./namegroups.js";
import { classifyImages, mergeRuleSets } from "./phenotype.js";
import { xlsxWorkbookBlob } from "./xlsx.js";

export const BACKUP_FORMAT = "motilityj-backup";
export const BACKUP_EXT = ".motilityj.json";

export function safeFileName(name) {
  return (name || "motilityj").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").trim().slice(0, 120) || "motilityj";
}

export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const CRC = (() => { const tb = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; tb[n] = c >>> 0; } return tb; })();
const crc32 = (bytes) => { let c = 0xffffffff; for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/** A PNG file (bytes) with its resolution (pHYs chunk) so that it opens at `dpi`. */
export function pngWithDpi(png, dpi) {
  const ppm = Math.round(dpi / 0.0254);
  const chunk = new Uint8Array(21);
  const dv = new DataView(chunk.buffer);
  dv.setUint32(0, 9);
  chunk.set([0x70, 0x48, 0x59, 0x73], 4); // "pHYs"
  dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
  dv.setUint32(17, crc32(chunk.subarray(4, 17)));
  const at = 33; // after the signature (8) and IHDR (25)
  const out = new Uint8Array(png.length + 21);
  out.set(png.subarray(0, at)); out.set(chunk, at); out.set(png.subarray(at), at + 21);
  return out;
}

/** The results table as shown (visible columns). */
export const resultRows = (images, exp, settings) => tableRows(images, exp, settings);

/** Tidy table of one experiment: one row per image with all metadata and measurements. */
export const tidyTable = (images, exp, settings) => tidyRows([{ exp, images }], settings);

/** Comparison vs control of one experiment: one row per condition (compare.js). Null without any control. */
export function comparisonTable(images, exp, settings) {
  const cmp = buildComparison(images, exp, settings);
  if (!cmp.nControls) return null;
  return comparisonRows(cmp, cmp.settings.groupBy.map((key) => ({ key, col: fieldDef(key).col })));
}

export function csvBlob(rows) {
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so that Excel reads UTF-8 file names correctly.
  return new Blob(["﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
}

/** Per-group summary of one experiment (Group by, namegroups.js): one row per group. Null without a grouping. */
export function groupTable(images, exp, settings) {
  const grouping = groupingOf(exp);
  if (grouping.by === "none") return null;
  const phenotypes = classifyImages(images, exp, settings);
  const groups = groupImages(images.map((img) => rowContext(img, exp, settings, { phenotypes })), grouping, experimentTemplate(exp));
  return groupSummaryRows([{ exp, by: grouping.by, groups }]);
}

/** Workbook: the results as shown, the tidy data (all metadata and measurements), when images are marked
 *  as controls the comparison vs control and, with a grouping, the summary of each group. */
export function excelBlob(images, exp, settings) {
  const results = resultRows(images, exp, settings);
  const tidy = tidyTable(images, exp, settings);
  const comparison = comparisonTable(images, exp, settings);
  const groups = groupTable(images, exp, settings);
  const widths = (rows) => rows[0].map((h) => Math.max(12, Math.min(30, h.length + 2)));
  return xlsxWorkbookBlob([
    { name: t("sheetResults"), rows: results, widths: [36, 14, ...results[0].slice(2).map(() => 16)] },
    { name: t("sheetTidy"), rows: tidy, widths: widths(tidy) },
    comparison ? { name: t("sheetComparison"), rows: comparison, widths: widths(comparison) } : null,
    groups ? { name: t("sheetGroups"), rows: groups, widths: widths(groups) } : null,
  ].filter(Boolean));
}

// ------------------------------------------------------------------ backup
const blobToDataUrl = (blob) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  r.readAsDataURL(blob);
});

async function dataUrlToBlob(url) {
  return (await fetch(url)).blob();
}

async function experimentEntry(exp) {
  const images = await db.listImages(exp.id);
  return {
    ...exp,
    series: (await db.listSeries(exp.id)).map(({ experimentId, ...rest }) => rest),
    images: await Promise.all(images.map(async ({ blob, thumb, experimentId, ...rest }) => ({
      ...rest, blob: await blobToDataUrl(blob), thumb: thumb ? await blobToDataUrl(thumb) : null,
    }))),
  };
}

/** The content of a .motilityj.json file. `name` is the experiment name (single) or a generic name. */
export async function makeBackup(experiments) {
  return {
    format: BACKUP_FORMAT,
    version: 1,
    name: experiments.length === 1 ? experiments[0].name : "MotilityJ",
    exportedAt: new Date().toISOString(),
    settings: await db.getSettings(),
    experiments: await Promise.all(experiments.map(experimentEntry)),
  };
}

export async function backupBlob(experiments) {
  return new Blob([JSON.stringify(await makeBackup(experiments))], { type: "application/json" });
}

/** Adds the experiments of a backup as new experiments. Returns how many were added. */
export async function restoreBackup(data) {
  if (!data || data.format !== BACKUP_FORMAT || !Array.isArray(data.experiments)) throw new Error(t("restoreInvalid"));
  const incoming = data.settings?.phenotypeRuleSets;
  if (Array.isArray(incoming) && incoming.length) { // custom phenotype rule sets of the backup (existing ids are kept)
    const st = await db.getSettings();
    await db.saveSettings({ ...st, phenotypeRuleSets: mergeRuleSets(st.phenotypeRuleSets, incoming) });
  }
  let n = 0;
  for (const e of data.experiments) {
    const now = Date.now();
    const exp = normalizeExperiment({ id: db.newId(), name: e.name || t("untitled"), created: e.created || now, updated: now, meta: e.meta, compare: e.compare ?? null,
      ...(e.charts && typeof e.charts === "object" ? { charts: e.charts } : {}), // chart options (chart.js normalises them on use)
      ...(Array.isArray(e.phenotypeRules) ? { phenotypeRules: e.phenotypeRules } : {}),
      ...(e.grouping ? { grouping: e.grouping } : {}), ...(typeof e.nameTemplate === "string" ? { nameTemplate: e.nameTemplate } : {}) });
    await db.putExperiment(exp);
    const seriesIds = new Map(); // time series: ids of the backup -> new ids (older backups have none)
    for (const s of e.series || []) {
      const id = db.newId();
      seriesIds.set(s.id, id);
      await db.putSeries({ ...s, id, experimentId: exp.id });
    }
    for (const im of e.images || []) {
      await db.putImage(normalizeImage({
        ...im, id: db.newId(), experimentId: exp.id, seriesId: seriesIds.get(im.seriesId) ?? null,
        blob: await dataUrlToBlob(im.blob), thumb: im.thumb ? await dataUrlToBlob(im.thumb) : null,
      }));
    }
    n++;
  }
  return n;
}

export async function readJsonFile(file) {
  try {
    return JSON.parse(await file.text());
  } catch {
    throw new Error(t("restoreInvalid"));
  }
}
