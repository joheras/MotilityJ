// App wiring of the Drive synchronisation (js/sync.js): the IndexedDB adapter, the engine of this browser and
// the triggers (on connect, after edits (debounced), when the connection comes back, every few minutes while the
// page is visible, and "Sync now"). Nothing runs unless Google Drive is configured and connected.
import * as db from "./db.js";
import * as drive from "./drive.js";
import { mergeRuleSets } from "./phenotype.js";
import { normalizeExperiment, normalizeImage } from "./metadata.js";
import { createSyncEngine } from "./sync.js";

const STATE_DB = "motilityj-sync";
const GLOBAL = "__global";
const DEBOUNCE_MS = 4000;
const PERIOD_MS = 5 * 60_000;

// ------------------------------------------------------------------ sync state (its own IndexedDB database)
let dbp = null;
function stateDb() {
  dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(STATE_DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore("state", { keyPath: "uid" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => { dbp = null; throw e; });
  return dbp;
}
async function tx(mode, fn) {
  const d = await stateDb();
  return new Promise((resolve, reject) => {
    const t = d.transaction("state", mode);
    const req = fn(t.objectStore("state"));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Transaction aborted"));
  });
}

const store = {
  newId: db.newId,
  listExperiments: db.listExperiments,
  getExperiment: db.getExperiment,
  putExperiment: db.putExperiment,
  deleteExperiment: db.deleteExperiment,
  listImages: db.listImages,
  getImage: db.getImage,
  normalizeImage, // canonical form for change detection: the defaults added on read are not edits
  normalizeExperiment,
  putImage: db.putImage,
  deleteImage: db.deleteImage,
  listSeries: db.listSeries,
  putSeries: db.putSeries,
  deleteSeries: db.deleteSeries,
  getSettings: db.getSettings,
  async mergeRuleSets(incoming) {
    const st = await db.getSettings();
    const merged = mergeRuleSets(st.phenotypeRuleSets, incoming);
    if (JSON.stringify(merged) !== JSON.stringify(st.phenotypeRuleSets ?? [])) await db.saveSettings({ ...st, phenotypeRuleSets: merged });
  },
  loadStates: async () => ((await tx("readonly", (s) => s.getAll())) || []).filter((s) => s.uid !== GLOBAL),
  saveState: (st) => tx("readwrite", (s) => s.put(st)),
  removeState: (uid) => tx("readwrite", (s) => s.delete(uid)),
  loadGlobal: async () => { const g = await tx("readonly", (s) => s.get(GLOBAL)); if (g) delete g.uid; return g; },
  saveGlobal: (g) => tx("readwrite", (s) => s.put({ ...g, uid: GLOBAL })),
};

// One synchronisation at a time in this browser, whatever the number of tabs (they share the data and the state).
const lock = (fn) => (navigator.locks ? navigator.locks.request("motilityj-sync", fn) : fn());

export const engine = createSyncEngine({ rest: drive.rest, store, device: drive.rest.deviceName(), lock });

/** Deletes every experiment of this browser and forgets their synchronisation, so that nothing is deleted from
 *  Google Drive or from other computers. */
export const clearLocalData = () => engine.forgetAll(db.clearAll);

// ------------------------------------------------------------------ run state and triggers
let timer = 0;
let lastError = null;
let started = false;
const listeners = new Set();
const emit = () => { for (const cb of listeners) { try { cb(); } catch (e) { console.error(e); } } };
engine.onChange(emit);

/** cb() whenever a sync state, the run state or the last error changes; returns an unsubscribe function. */
export function onSyncChange(cb) { listeners.add(cb); return () => listeners.delete(cb); }
export const isSyncing = () => engine.isRunning();
export const lastSyncError = () => lastError;
export const syncAvailable = () => { try { return drive.isConfigured(); } catch { return false; } };

/** True when this browser has something to synchronise: always with "sync all" (the default), so connecting
 *  Google Drive synchronises every experiment and finds the ones shared with this account. */
async function anythingToSync() {
  const g = await engine.getGlobal();
  return g.syncAll || (await engine.states()).some((s) => s.enabled);
}

/** Runs a full sync now (manual "Sync now"; also discovers experiments synchronised from other computers). */
export async function syncNow({ quiet = false } = {}) {
  clearTimeout(timer);
  if (!drive.isConnected()) {
    if (quiet) return null;
    await (await import("./drive-ui.js")).connectDrive();
  }
  lastError = null;
  emit();
  try {
    const r = await engine.syncAll();
    emit();
    return r;
  } catch (e) {
    lastError = e;
    emit();
    if (!quiet) throw e;
    return null;
  }
}

function schedule(ms) {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    if (!drive.isConnected() || !(await anythingToSync())) return;
    syncNow({ quiet: true });
  }, ms);
}

/** Called once at boot by app.js. */
export function startSync() {
  if (started || !syncAvailable()) return;
  started = true;
  drive.resumeSession(); // connected before in this browser: the first click renews the Google session
  drive.onStatusChange((s) => { if (s === "connected") schedule(0); });
  db.onChange(({ experimentId, sync }) => {
    if (sync) return;
    if (experimentId) engine.markPending(experimentId).catch(() => {});
    schedule(DEBOUNCE_MS);
  });
  window.addEventListener("online", () => schedule(0));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") schedule(1000); });
  setInterval(() => { if (document.visibilityState === "visible") schedule(0); }, PERIOD_MS);
}

/** Turns sync on for one experiment and runs it. */
export async function enableSync(exp) {
  await engine.enable(exp.id);
  return syncNow();
}

/** The share link of a synchronised experiment: opens it in MotilityJ through the Google Picker. */
export function shareLink(folderId) {
  return `${location.origin}${location.pathname}#/open/${encodeURIComponent(folderId)}`;
}
