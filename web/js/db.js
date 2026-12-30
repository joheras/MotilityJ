// IndexedDB storage: experiments, images (downscaled Blob + thumbnail + analysis result) and settings.
//
// experiment = { id, name, created, updated }
// experiment.meta = assay defaults, image.meta = per-image metadata and overrides (see metadata.js)
// image = { id, experimentId, name, blob, thumb, width, height, origWidth, origHeight, scale, added,
//           notes, meta, result: null | { klass "complete"|"incomplete"|"none", confidence, plate, plateEdited,
//             doubt, contour, areaPx, edited, checked, analysedAt, analyzer, analyzerVersion, appVersion },
//           capturedAt?, seriesId?, timeH?, quality?, source? }
//   scale = width / origWidth (the stored image may be downscaled; coordinates are in stored pixels)
//   capturedAt = capture time in ms (EXIF DateTimeOriginal, else the file's lastModified), recorded at import
//   seriesId / timeH = plate series the image belongs to and its time point in hours (see series.js)
//   quality = photo quality report at import (quality-ui.js storedQuality; plate in stored pixels), null if unchecked
//   source = { drive, device, sentAt } for photos imported from the Drive inbox (pages/inbox.js)
// series = { id, experimentId, name, created, params } : one physical plate photographed over time
// experiment.uid = stable id shared by every copy synchronised through Google Drive (= id unless pulled by js/sync.js)
// modified = time of the last local edit of an experiment, image or series (set by put*; js/sync.js uses it for
//   "last edit wins"); onChange(cb) reports every write so that js/sync.js can mark experiments as pending.

import { DEFAULT_PLATE_DIAMETER_MM } from "./config.js";
import { normalizeExperiment, normalizeImage } from "./metadata.js";

const DB_NAME = "motilityj";
const DB_VERSION = 2; // 2: per-image assay metadata (migrated) + series store (time series of one plate)
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      if (!db.objectStoreNames.contains("experiments")) db.createObjectStore("experiments", { keyPath: "id" });
      if (!db.objectStoreNames.contains("images")) {
        db.createObjectStore("images", { keyPath: "id" }).createIndex("experimentId", "experimentId");
      }
      if (!db.objectStoreNames.contains("settings")) db.createObjectStore("settings", { keyPath: "key" });
      if (e.oldVersion >= 1 && e.oldVersion < 2) migrateMetadata(req.transaction);
      if (!db.objectStoreNames.contains("series")) {
        db.createObjectStore("series", { keyPath: "id" }).createIndex("experimentId", "experimentId");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("The database is open in an older version of the app in another tab."));
  });
  return dbPromise;
}

// v1 -> v2: add the empty assay metadata to existing experiments and images.
function migrateMetadata(tx) {
  for (const [store, normalize] of [["experiments", normalizeExperiment], ["images", normalizeImage]]) {
    tx.objectStore(store).openCursor().onsuccess = (ev) => {
      const cur = ev.target.result;
      if (!cur) return;
      cur.update(normalize(cur.value));
      cur.continue();
    };
  }
}

const done = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

async function run(stores, mode, fn) {
  const db = await open();
  const tx = db.transaction(stores, mode);
  const result = await fn(tx);
  await new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error("Transaction aborted"));
  });
  return result;
}

// ------------------------------------------------------------- change events (js/sync.js)
const changeListeners = new Set();
/** cb({ store, id, experimentId, deleted, sync }) after every write (sync: written by js/sync.js); returns an unsubscribe function. */
export function onChange(cb) { changeListeners.add(cb); return () => changeListeners.delete(cb); }
function changed(store, id, experimentId, deleted = false, sync = false) {
  for (const cb of changeListeners) { try { cb({ store, id, experimentId, deleted, sync }); } catch (e) { console.error(e); } }
}
/** opts.sync: write from js/sync.js (keeps the record's own `modified`). */
/** opts.expect: the record as js/sync.js read it; nothing is written (false is returned) if it was edited or deleted since. */
const stamp = (rec, opts) => { if (!opts?.sync) rec.modified = Date.now(); return rec; };

// ------------------------------------------------- records read before someone else changed them
// A page keeps the record it read while js/sync.js, a batch analysis or another tab may write a newer one. Each
// record remembers how it was read; saving it writes only what was changed on it and keeps the rest of the newer one.
const asRead = new WeakMap(); // record -> { modified, fields: { key: JSON } }
const isBlob = (v) => typeof Blob !== "undefined" && v instanceof Blob;
const fieldsOf = (rec) => Object.fromEntries(Object.entries(rec).filter(([, v]) => !isBlob(v)).map(([k, v]) => [k, JSON.stringify(v)]));
function remember(rec) {
  if (rec) asRead.set(rec, { modified: rec.modified, fields: fieldsOf(rec) });
  return rec;
}

/** Brings into `rec` the fields of `cur` (what is stored now) that were not changed on `rec` since it was read. */
function mergeNewer(rec, cur) {
  const base = asRead.get(rec);
  if (!base || !cur || cur.modified === base.modified) return;
  const now = fieldsOf(rec);
  for (const k of new Set([...Object.keys(base.fields), ...Object.keys(now), ...Object.keys(cur)])) {
    if (isBlob(rec[k]) || isBlob(cur[k])) continue; // image bytes do not change after the import
    if (now[k] === base.fields[k]) {
      if (cur[k] === undefined) delete rec[k]; else rec[k] = cur[k];
    } else if (k === "meta" && rec.meta && cur.meta) { // metadata: field by field
      const was = JSON.parse(base.fields.meta ?? "{}") || {};
      for (const f of new Set([...Object.keys(was), ...Object.keys(rec.meta), ...Object.keys(cur.meta)])) {
        if (JSON.stringify(rec.meta[f]) === JSON.stringify(was[f])) rec.meta[f] = cur.meta[f];
      }
    }
  }
}

/** Writes a record in one transaction; returns false when opts.expect does not hold. */
async function putRecord(store, rec, normalize, opts) {
  const written = await run(store, "readwrite", async (tx) => {
    const os = tx.objectStore(store);
    if (opts?.expect || (!opts?.sync && asRead.has(rec))) {
      const cur = normalize(await done(os.get(rec.id)));
      if (opts?.expect && (!cur || cur.modified !== opts.expect.modified)) return false;
      if (!opts?.sync) mergeNewer(rec, cur);
    }
    await done(os.put(stamp(rec, opts)));
    return true;
  });
  if (written) remember(rec);
  return written;
}

export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

// ------------------------------------------------------------- experiments
export async function listExperiments() {
  const all = await run("experiments", "readonly", (tx) => done(tx.objectStore("experiments").getAll()));
  all.forEach((e) => remember(normalizeExperiment(e)));
  return all.sort((a, b) => b.updated - a.updated);
}
export const getExperiment = async (id) => remember(normalizeExperiment(await run("experiments", "readonly", (tx) => done(tx.objectStore("experiments").get(id)))));
export async function putExperiment(exp, opts) {
  exp.uid ??= exp.id;
  if (!(await putRecord("experiments", exp, normalizeExperiment, opts))) return false;
  changed("experiments", exp.id, exp.id, false, Boolean(opts?.sync));
  return true;
}

export async function createExperiment(name) {
  const now = Date.now();
  const id = newId();
  const exp = normalizeExperiment({ id, uid: id, name, created: now, updated: now, meta: {} });
  await putExperiment(exp);
  return exp;
}

export async function touchExperiment(id) {
  await run("experiments", "readwrite", async (tx) => {
    const exp = await done(tx.objectStore("experiments").get(id));
    if (exp) { exp.updated = Date.now(); tx.objectStore("experiments").put(exp); }
  });
}

export async function deleteExperiment(id, opts) {
  await run(["experiments", "images", "series"], "readwrite", async (tx) => {
    tx.objectStore("experiments").delete(id);
    const keys = await done(tx.objectStore("images").index("experimentId").getAllKeys(id));
    for (const k of keys) tx.objectStore("images").delete(k);
    const series = await done(tx.objectStore("series").index("experimentId").getAllKeys(id));
    for (const k of series) tx.objectStore("series").delete(k);
  });
  changed("experiments", id, id, true, Boolean(opts?.sync));
}

// ------------------------------------------------------------------ images
export async function listImages(experimentId) {
  const all = await run("images", "readonly", (tx) => done(tx.objectStore("images").index("experimentId").getAll(experimentId)));
  all.forEach((i) => remember(normalizeImage(i)));
  return all.sort((a, b) => a.added - b.added || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export const getImage = async (id) => remember(normalizeImage(await run("images", "readonly", (tx) => done(tx.objectStore("images").get(id)))));
/** Saves an image. If it changed since `img` was read, only the fields changed on `img` are written and the
 *  newer values of the others are brought into `img`. */
export async function putImage(img, opts) {
  if (!(await putRecord("images", img, normalizeImage, opts))) return false;
  changed("images", img.id, img.experimentId, false, Boolean(opts?.sync));
  return true;
}
/** Brings what is stored now into an image read before (no unsaved changes on it). False when it no longer exists. */
export async function refreshImage(img) {
  const cur = await getImage(img.id);
  if (!cur) return false;
  for (const k of Object.keys(img)) if (!(k in cur)) delete img[k];
  Object.assign(img, cur);
  remember(img);
  return true;
}
export async function deleteImage(id, opts) {
  const experimentId = await run("images", "readwrite", async (tx) => {
    const img = await done(tx.objectStore("images").get(id));
    if (opts?.expect && img && img.modified !== opts.expect.modified) return false;
    tx.objectStore("images").delete(id);
    return img?.experimentId;
  });
  if (experimentId === false) return false;
  changed("images", id, experimentId, true, Boolean(opts?.sync));
  return true;
}

// ------------------------------------------------------------------ series
export async function listSeries(experimentId) {
  const all = await run("series", "readonly", (tx) => done(tx.objectStore("series").index("experimentId").getAll(experimentId)));
  return all.sort((a, b) => a.created - b.created || a.name.localeCompare(b.name, undefined, { numeric: true }));
}
export const getSeries = (id) => run("series", "readonly", (tx) => done(tx.objectStore("series").get(id)));
export async function putSeries(series, opts) {
  await run("series", "readwrite", (tx) => done(tx.objectStore("series").put(stamp(series, opts))));
  changed("series", series.id, series.experimentId, false, Boolean(opts?.sync));
}

/** Deletes a series; its images stay in the experiment (they keep their time, timeH). */
export async function deleteSeries(id, opts) {
  const experimentId = await run(["series", "images"], "readwrite", async (tx) => {
    const series = await done(tx.objectStore("series").get(id));
    tx.objectStore("series").delete(id);
    if (!series) return undefined;
    const images = await done(tx.objectStore("images").index("experimentId").getAll(series.experimentId));
    const now = Date.now();
    for (const img of images) if (img.seriesId === id) { img.seriesId = null; img.modified = now; tx.objectStore("images").put(img); }
    return series.experimentId;
  });
  if (experimentId) changed("series", id, experimentId, true, Boolean(opts?.sync));
}

// ---------------------------------------------------------------- settings
// resultColumns: ids of the optional columns shown in the results table (null = default set, see columns.js).
const DEFAULT_SETTINGS = { plateDiameterMm: DEFAULT_PLATE_DIAMETER_MM, manualPxPerMm: null, resultColumns: null,
  analyzer: "deepmotility", useFileScale: false };

export async function getSettings() {
  const row = await run("settings", "readonly", (tx) => done(tx.objectStore("settings").get("settings")));
  return { ...DEFAULT_SETTINGS, ...(row?.value || {}) };
}
export const saveSettings = (value) =>
  run("settings", "readwrite", (tx) => done(tx.objectStore("settings").put({ key: "settings", value })));

/** Only the local data: use clearLocalData() of js/sync-app.js, or the next synchronisation takes it as deletions. */
export async function clearAll() {
  await run(["experiments", "images", "series"], "readwrite", (tx) => {
    tx.objectStore("experiments").clear();
    tx.objectStore("images").clear();
    tx.objectStore("series").clear();
  });
}
