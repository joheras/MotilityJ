// Synchronisation of experiments through Google Drive (several computers, and people the experiment is shared with).
// Pure core: createSyncEngine() takes the Drive helpers (drive.js `rest`) and a local store adapter, so that
// js/drive.mock-test.html can run two simulated devices against one fake Drive. The app wiring (IndexedDB
// adapter, triggers) is at the end of this file; the UI is js/sync-ui.js.
//
// Layout in Drive (one folder per experiment, found by appProperties, never by name):
//   MotilityJ/Experiments/<name> [<uid 8>]/        appProperties { mj: "sync-folder", uid, deleted? }
//     experiment.json      { format: "motilityj-sync", uid, exp (fields), series, images (uid index),
//                            tombstones { imageUid: time }, settings { phenotypeRuleSets }, modified, device, deleted? }
//     <imageUid>.json      image record: metadata, notes, result, quality… (no bytes)  appProperties k = "rec"
//     <imageUid>.jpg|png   the stored image Blob as is                                  k = "blob"
//     <imageUid>.thumb.jpg the thumbnail                                                k = "thumb"
// Editing a result uploads only <imageUid>.json; image bytes are uploaded once.
//
// Change detection: per item (experiment fields + series as one item, each image record) this device keeps the
// hash and the Drive version it last synchronised ("base"). Local change = hash differs from the base; remote
// change = Drive version (and content) differs from the base. Nothing has to be queued while offline: the next
// sync finds every difference.
// Both sides changed the same item since the last sync: THIS DEVICE'S EDIT WINS (it is uploaded and replaces the
// Drive version), without asking or flagging the experiment. The replaced version is not lost: the last
// MAX_REPLACED are kept quietly in the sync state (`conflicts`) and can be restored from the sync dialog. An item
// that was not edited here always takes the Drive version. An edit always beats a deletion (no data is lost);
// deletions travel as tombstones in experiment.json. Deleting a synced experiment marks it deleted in Drive
// (files kept, so it can be recovered from Drive) and removes it from other devices.
// Change detection compares hashes of the CANONICAL form of a record (store.normalizeImage/normalizeExperiment,
// then a JSON round trip), so the defaults that IndexedDB reads add, or another app version's extra fields, never
// look like an edit.
// Shared experiments: role "reader" never writes to Drive (local edits are overwritten by the owner's).
//
// Engine API:
//   const engine = createSyncEngine({ rest, store, device })
//   engine.syncAll()                       -> { synced, errors }   (one run at a time; a call during a run reruns)
//   engine.syncExperiment(uid)
//   engine.enable(expId) / engine.disable(uid) / engine.setSyncAll(bool) / engine.getGlobal()
//   engine.states() / engine.state(uid) / engine.onChange(cb)
//   engine.addShared(folderId)             -> state (folder picked with the Google Picker)
//   engine.addBundle(fileId)               -> state of a shared experiment opened from its single file (see below)
//   engine.prepareShare(uid)               -> writes the experiment's single shared file now (before sharing the link)
//   engine.invites()                       -> experiments shared with this account that are not here yet
//   engine.acceptInvite(folderId) / engine.dismissInvite(folderId)
// Sync all is ON by default (global.syncAll): connecting Google Drive synchronises every experiment of this
// browser and brings the ones of the user's other computers, without pressing anything. It can be turned off.
// Shared experiments travel as ONE FILE: with drive.file, choosing a folder in the Google Picker gives no access
// to its contents, so the owner's app also keeps "<name>.motilityj" (BUNDLE_MIME, appProperties mj=bundle, uid)
// in the experiment folder with everything (experiment, series, image records and image bytes as base64). It is
// written once the experiment is shared (st.shareBundle) and rewritten when the content changes. Recipients pick
// only that file; their state has mode "bundle" and they synchronise it: owner changes are applied (an item
// edited on the recipient's computer since it last read the file wins, for writers), and writers write their
// edits back into the file, which the owner's app merges into the experiment on its next sync.
// Every full sync also looks for MotilityJ experiment folders shared with this account
// (sharedWithMe; drive.file lets the app see files created by MotilityJ, also in other people's Drive) that
// are not added yet, and lists them as invitations (global.invites) for the UI to announce.
//   engine.share(uid, email, role, message) / engine.listShares(uid) / engine.unshare(uid, permissionId)
//   engine.restoreConflict(uid, index) / engine.dismissConflicts(uid)
//   engine.markPending(expId)
//   engine.forgetAll(clear)                -> "delete all data" of this browser: forgets every state, then clear()
//
// Deletions: an image or experiment is deleted here only when Drive says so (a tombstone, or `deleted` in
// experiment.json). Files that are simply gone, or a folder in the Drive trash, never delete local data.
// Local records may be edited while a run is downloading: writes pass the record that was read (`expect`), and one
// edited since is left alone for the next run.
// Several tabs share the stored states: every run takes `lock` and reads them again first.
//
// store adapter: listExperiments, getExperiment, putExperiment(exp, {sync, expect}), deleteExperiment(id, {sync}), listImages,
//   putImage(img, {sync, expect}) and deleteImage(id, {sync, expect}) -> false if not as expected, listSeries, putSeries(s, {sync}), deleteSeries(id, {sync}), newId,
//   getSettings?, mergeRuleSets?(remoteRuleSets),
//   loadStates() -> state[], saveState(state), removeState(uid), loadGlobal(), saveGlobal(g)

const FORMAT = "motilityj-sync";
const EXP_FILE = "experiment.json";
const FOLDER = "Experiments";
const STATE_FIELDS_EXCLUDED = new Set(["id", "uid", "updated", "modified", "experimentId", "blob", "thumb"]);

// ------------------------------------------------------------------ hashing (stable, synchronous)
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") {
    if (typeof Blob !== "undefined" && v instanceof Blob) return `"blob:${v.type}:${v.size}"`;
    return `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}
export function hashOf(v) {
  const s = stable(v);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ c, 2246822519) >>> 0;
  }
  return h1.toString(36) + h2.toString(36) + s.length.toString(36);
}
const strip = (rec) => Object.fromEntries(Object.entries(rec || {}).filter(([k, v]) => !STATE_FIELDS_EXCLUDED.has(k) && v !== undefined));

/** The synchronised content of an image (what <uid>.json holds besides its envelope). */
export const imageData = (img) => strip(img);
/** The synchronised content of an experiment: its fields and its series. */
export function experimentData(exp, series) {
  return { exp: strip(exp), series: series.map(strip0).sort((a, b) => String(a.id).localeCompare(String(b.id))) };
}
function strip0(s) { const { experimentId, modified, ...rest } = s; return rest; }
const blobSig = (b) => (b ? `${b.type}:${b.size}` : "");
const json = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const MAX_REPLACED = 200, MAX_REPLACED_ITEM = 5; // replaced versions kept: per experiment, and of one image
export const BUNDLE_MIME = "application/vnd.motilityj+json";
const BUNDLE_FORMAT = "motilityj-bundle";

async function blobToB64(b) {
  const u = new Uint8Array(await b.arrayBuffer());
  let out = "";
  for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(out);
}
function b64ToBlob(s, type) {
  const bin = atob(s);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type });
}
const packedSig = (p) => (p ? `${p.type}:${p.size}` : "");
const extOf = (type) => (/png/.test(type) ? "png" : /webp/.test(type) ? "webp" : "jpg");
const lastEdit = (exp, series) => Math.max(exp?.modified || 0, ...series.map((s) => s.modified || 0));

// ------------------------------------------------------------------ engine
export function createSyncEngine({ rest, store, device = "browser", now = () => Date.now(), lock = (fn) => fn() }) {
  // Canonical (normalised, JSON-safe) content: what is hashed, uploaded and compared on every device.
  const normImg = store.normalizeImage || ((x) => x);
  const normExp = store.normalizeExperiment || ((x) => x);
  const canonImg = (img) => { const d = json(strip(img)); return strip(json(normImg(d) || d)); };
  const canonExpData = (exp, series) => {
    const d = experimentData(exp, series);
    const e = json(d.exp);
    return { exp: strip(json(normExp(e) || e)), series: json(d.series) };
  };
  const replaced = (st, entry) => {
    st.conflicts.push(entry);
    const same = st.conflicts.filter((c) => c.kind === entry.kind && c.id === entry.id);
    if (same.length > MAX_REPLACED_ITEM) st.conflicts.splice(st.conflicts.indexOf(same[0]), 1);
    if (st.conflicts.length > MAX_REPLACED) st.conflicts.splice(0, st.conflicts.length - MAX_REPLACED);
  };
  let states = null; // Map uid -> state
  let global = null;
  let expFolder = null;
  const listeners = new Set();
  let running = null, rerun = false;

  let writes = 0; // state writes of this tab, to notice one made while reading
  async function reload(inRun = false) {
    let n, list, g;
    do { n = writes; list = await store.loadStates(); g = await store.loadGlobal(); } while (n !== writes);
    if (states && running && !inRun) return; // a run started meanwhile: it works on its own objects
    states = new Map(list.map((s) => [s.uid, s]));
    global = { syncAll: true, lastSync: 0, invites: [], dismissedInvites: [], ...(g || {}) };
    // Sync all became the default: turn it on unless the user switched it off on purpose.
    if (!global.syncAllChosen) global.syncAll = true;
  }
  /** The states as stored (another tab may have changed them), or those of the run going on in this tab. */
  const load = async () => { if (!states || !running) await reload(); };
  const saveGlobal = () => { writes++; return store.saveGlobal(global); };
  const emit = () => { for (const cb of listeners) { try { cb(); } catch (e) { console.error(e); } } };
  async function save(st) { writes++; states.set(st.uid, st); await store.saveState(st); emit(); }
  async function drop(uid) { writes++; states.delete(uid); await store.removeState(uid); emit(); }
  const blank = (uid, extra) => ({ uid, expId: null, enabled: true, folderId: null, role: "owner", shared: false,
    status: "pending", error: "", lastSync: 0, exp: null, items: {}, tombstones: {}, conflicts: [], missing: 0, ...extra });

  async function experimentsFolder() {
    if (!expFolder) expFolder = await rest.folder(FOLDER, await rest.root());
    return expFolder;
  }

  // ---------------------------------------------------------------- one experiment
  async function syncOne(st) {
    if (st.mode === "bundle") return syncBundle(st);
    let local = st.expId ? await store.getExperiment(st.expId) : null;
    const writer = st.role !== "reader";

    // Deleted locally after having been synchronised: mark it deleted in Drive (owner) and forget it.
    if (st.expId && !local) {
      if (st.folderId && st.role === "owner") {
        const files = await listFolder(st.folderId);
        const docFile = files.find((f) => f.appProperties?.k === "exp");
        const doc = docFile ? await readJson(docFile.id) : { format: FORMAT, uid: st.uid };
        await writeDoc(st, docFile, { ...doc, deleted: true, deletedAt: now(), modified: now(), device });
        await rest.patch(st.folderId, { appProperties: { deleted: "1" } });
      }
      await drop(st.uid);
      return "deleted";
    }

    // Folder of the experiment (created by its first writer).
    if (!st.folderId) {
      if (!local) throw new Error("Nothing to synchronise.");
      const parent = await experimentsFolder();
      const found = await rest.list(`${rest.quote(parent)} in parents and trashed = false and appProperties has { key='mj' and value='sync-folder' } and appProperties has { key='uid' and value=${rest.quote(st.uid)} }`);
      st.folderId = found[0]?.id ?? (await rest.createFolder(`${rest.safeName(local.name)} [${st.uid.slice(0, 8)}]`, parent, { mj: "sync-folder", uid: st.uid })).id;
    }
    if (st.shared) {
      const f = await rest.getFile(st.folderId, "id,name,ownedByMe,capabilities(canEdit)");
      st.role = f.ownedByMe ? "owner" : f.capabilities?.canEdit ? "writer" : "reader";
    }

    const files = await listFolder(st.folderId);
    if (st.exp && !files.some((f) => f.appProperties?.k === "exp") && (await rest.getFile(st.folderId, "id,trashed")).trashed) {
      throw Object.assign(new Error("The folder of this experiment is in the Google Drive trash. Nothing was deleted here: restore the folder in Google Drive, or stop synchronising the experiment."), { kind: "trashed" });
    }
    const bundleFile = files.find((f) => f.appProperties?.mj === "bundle");
    const wasHere = Boolean(local);
    if (wasHere && st.role === "owner" && bundleFile) await mergeBundleEdits(st, local, bundleFile); // recipients' edits
    const docFile = files.find((f) => f.appProperties?.k === "exp");
    let doc = null; // remote experiment.json, read only when it changed since the base
    if (docFile && (!st.exp || st.exp.version !== docFile.version || st.exp.fileId !== docFile.id)) doc = await readJson(docFile.id);
    if (!docFile && !local) { st.status = "access"; st.missing = 1; return "access"; } // shared folder whose files the app cannot see yet

    let revived = false;
    if (doc?.deleted) {
      const edited = local && st.role !== "reader" && (hashOf(await localExpData(local)) !== st.exp?.hash
        || (await store.listImages(local.id)).some((i) => hashOf(canonImg(i)) !== st.items[i.id]?.hash));
      if (!edited) {
        if (local) await store.deleteExperiment(local.id, { sync: true });
        await drop(st.uid);
        return "deleted";
      }
      doc = { ...doc, deleted: false }; // edited here after it was deleted elsewhere: an edit beats a deletion
      revived = true;
      await rest.patch(st.folderId, { appProperties: { deleted: null } });
    }

    // New on this device: create the local experiment from Drive.
    if (!local) {
      const id = store.newId();
      local = { ...doc.exp, id, uid: st.uid, updated: now(), modified: doc.modified || now() };
      await store.putExperiment(local, { sync: true });
      for (const s of doc.series || []) await store.putSeries({ ...s, experimentId: id, modified: doc.modified || 0 }, { sync: true });
      if (doc.settings?.phenotypeRuleSets?.length && store.mergeRuleSets) await store.mergeRuleSets(doc.settings.phenotypeRuleSets);
      st.expId = id;
      st.exp = { fileId: docFile.id, version: docFile.version, hash: hashOf(await localExpData(local)) };
    }

    let docDirty = !docFile || revived;
    const tombs = { ...st.tombstones, ...(doc?.tombstones || {}) };

    // ---- experiment fields + series
    const series = await store.listSeries(local.id);
    const localData = canonExpData(local, series);
    const localHash = hashOf(localData);
    const base = st.exp?.hash;
    const localChanged = localHash !== base;
    const remoteData = doc ? (() => { const e = json(doc.exp || {}); return { exp: strip(json(normExp(e) || e)), series: json(doc.series || []) }; })() : null;
    const remoteHash = remoteData ? hashOf(remoteData) : base;
    const remoteChanged = remoteData && remoteHash !== base;
    let syncedHash = localHash; // what this device and Drive agree on after this run, unless experiment.json is written
    if (remoteChanged && (!localChanged || !writer)) {
      if (localChanged && localHash !== remoteHash) replaced(st, { kind: "experiment", id: st.uid, name: local.name, at: now(), kept: "remote", device: doc.device || "", lost: localData });
      if (await applyExp(local, series, remoteData, doc.modified)) syncedHash = remoteHash;
      else { // edited here while experiment.json was being read: same as edited on both sides
        replaced(st, { kind: "experiment", id: st.uid, name: local.name, at: now(), kept: "local", device: doc.device || "", lost: remoteData });
        docDirty = true;
      }
    } else if (localChanged && remoteChanged && remoteHash !== localHash) {
      // Edited here and in Drive: this device's version wins; the Drive one is kept quietly.
      replaced(st, { kind: "experiment", id: st.uid, name: local.name, at: now(), kept: "local", device: doc.device || "", lost: remoteData });
      docDirty = true;
    } else if (localChanged && writer && remoteHash !== localHash) {
      docDirty = true;
    }
    if (doc?.settings?.phenotypeRuleSets?.length && store.mergeRuleSets) await store.mergeRuleSets(doc.settings.phenotypeRuleSets);

    // ---- images
    const byKey = new Map();
    for (const f of files) {
      const img = f.appProperties?.img;
      if (!img) continue;
      const e = byKey.get(img) ?? {};
      e[f.appProperties.k] = f;
      byKey.set(img, e);
    }
    const localImgs = new Map((await store.listImages(local.id)).map((i) => [i.id, i]));
    const uids = new Set([...localImgs.keys(), ...byKey.keys(), ...Object.keys(st.items)]);
    let pending = 0, done = 0, lastEmit = 0;
    // Progress for the UI ("Loading … 12 / 40 images"), reported at most every 300 ms.
    const progress = (final = false) => {
      st.progress = final ? null : { done, total: uids.size, name: local.name };
      if (final || now() - lastEmit > 300) { lastEmit = now(); emit(); }
    };
    progress();
    for (const uid of uids) {
      const L = localImgs.get(uid), R = byKey.get(uid)?.rec ? byKey.get(uid) : null, B = st.items[uid];
      done++;
      try {
        const r = await syncImage(st, local, uid, L, R, B, byKey.get(uid) || {}, tombs, writer);
        if (r === "tomb") { tombs[uid] = now(); docDirty = true; }
        if (r === "untomb") { delete tombs[uid]; docDirty = true; }
        if (r === "pending") pending++;
        if (r === "pushedNew") docDirty = true;
      } catch (e) {
        if (e?.kind === "auth" || e?.kind === "offline") { progress(true); throw e; }
        pending++;
        st.error = e.message || String(e);
      }
      progress();
    }
    progress(true);

    // Images listed in experiment.json that this account cannot see (shared folder; drive.file access).
    const index = doc?.images || st.index || [];
    st.index = index;
    st.missing = index.filter((u) => !byKey.get(u)?.rec && !tombs[u] && !localImgs.has(u) && !st.items[u]).length;

    // ---- experiment.json
    const indexNow = [...new Set([...Object.keys(st.items), ...index])].filter((u) => !tombs[u]).sort();
    if (writer && (docDirty || stable(Object.keys(tombs).sort()) !== stable(Object.keys(doc?.tombstones || st.tombstones || {}).sort())
      || (doc && stable(indexNow) !== stable([...(doc.images || [])].sort())))) docDirty = true;
    st.tombstones = tombs;
    const finalSeries = await store.listSeries(local.id);
    const finalData = canonExpData((await store.getExperiment(local.id)) || local, finalSeries); // as read back (normalised)
    if (writer && docDirty) {
      const settings = store.getSettings ? await store.getSettings() : null;
      const out = {
        format: FORMAT, version: 1, uid: st.uid, name: local.name, ...finalData, images: indexNow, tombstones: tombs,
        settings: settings?.phenotypeRuleSets?.length ? { phenotypeRuleSets: settings.phenotypeRuleSets } : {},
        modified: lastEdit(local, finalSeries) || now(), device,
      };
      const file = await writeDoc(st, docFile, out);
      st.exp = { fileId: file.id, version: file.version, hash: hashOf(finalData) };
    } else if (docFile) {
      st.exp = { fileId: docFile.id, version: docFile.version, hash: writer ? syncedHash : (remoteData ? hashOf(remoteData) : st.exp?.hash) };
    }
    st.pending = pending;
    if (st.role === "owner" && (st.shareBundle || bundleFile)) {
      const cur = await store.getExperiment(local.id);
      if (cur && !wasHere && bundleFile) await mergeBundleEdits(st, cur, bundleFile); // just brought from the folder
      if (cur) await writeOwnerBundle(st, cur, bundleFile);
    }
    return pending ? "pending" : "ok";
  }

  async function localExpData(local) { return canonExpData(local, await store.listSeries(local.id)); }

  async function applyExp(local, series, remote, modified) {
    const { id, uid } = local, read = { modified: local.modified };
    for (const k of Object.keys(local)) delete local[k];
    Object.assign(local, remote.exp, { id, uid, updated: now(), modified: modified || now() });
    if ((await store.putExperiment(local, { sync: true, expect: read })) === false) return false;
    const want = new Map(remote.series.map((s) => [s.id, s]));
    for (const s of series) if (!want.has(s.id)) await store.deleteSeries(s.id, { sync: true });
    for (const s of remote.series) {
      const cur = series.find((x) => x.id === s.id);
      if (!cur || hashOf(strip0(cur)) !== hashOf(s)) await store.putSeries({ ...s, experimentId: id, modified: modified || 0 }, { sync: true });
    }
    return true;
  }

  async function syncImage(st, exp, uid, L, R, B, parts, tombs, writer) {
    const conflict = (kept, lost, otherDevice) => replaced(st, { kind: "image", id: uid, name: (L?.name || lost?.name || uid), at: now(), kept, device: otherDevice || "", lost });
    const hashRec = (rec) => hashOf(canonImg(rec.data));
    const pull = async (rec) => ((await pullImage(st, exp, uid, rec, parts, L)) ? "ok" : "pending"); // pending: edited meanwhile

    if (L && !B) {
      if (R) { // the same image on both sides without a base (e.g. sync re-enabled): adopt, or this device's version
        const rec = await readJson(R.rec.id);
        if (hashRec(rec) === hashOf(canonImg(L))) { st.items[uid] = baseOf(L, parts); return "ok"; }
        if (!writer) { conflict("remote", canonImg(L), rec.device); return pull(rec); }
        conflict("local", rec.data, rec.device);
        await pushImage(st, uid, L, parts);
        return "ok";
      }
      if (!writer) return "ok";
      await pushImage(st, uid, L, parts);
      return tombs[uid] ? "untomb" : "pushedNew";
    }
    if (L && B && !R) { // removed from Drive
      const edited = hashOf(canonImg(L)) !== B.hash; // edited here since the last sync: an edit beats a deletion
      if (edited && writer) { await pushImage(st, uid, L, {}); return "untomb"; }
      if (!tombs[uid]) { // no one deleted it in MotilityJ: its files were removed from Drive by hand, or a deletion is under way
        if (!writer) return "ok";
        if (!B.gone) { B.gone = now(); return "pending"; }
        await pushImage(st, uid, L, {});
        return "pushedNew";
      }
      if (!writer && edited) conflict("remote", canonImg(L), "");
      if ((await store.deleteImage(uid, { sync: true, expect: L })) === false) return "pending";
      delete st.items[uid];
      return "ok";
    }
    if (!L && B) { // deleted on this device
      if (R && R.rec.version !== B.rec?.version) { // edited elsewhere since: an edit beats a deletion
        const rec = await readJson(R.rec.id);
        return pull(rec);
      }
      delete st.items[uid];
      if (!writer) return "ok";
      for (const f of [parts.rec, parts.blob, parts.thumb]) if (f) {
        try { await rest.remove(f.id); } catch (e) { if (e?.kind !== "notFound" && e?.kind !== "permission") throw e; }
      }
      return "tomb";
    }
    if (!L && !B && R) { // new in Drive
      if (!parts.blob) return "pending"; // still being uploaded by the other device
      const rec = await readJson(R.rec.id);
      await pullImage(st, exp, uid, rec, parts, null);
      return tombs[uid] ? "untomb" : "ok";
    }
    if (L && B && R) {
      delete B.gone;
      const localChanged = hashOf(canonImg(L)) !== B.hash;
      const remoteChanged = R.rec.version !== B.rec?.version || R.rec.id !== B.rec?.fileId;
      const blobChanged = blobSig(L.blob) !== B.blob?.sig || blobSig(L.thumb) !== (B.thumb?.sig || "");
      if (!localChanged && !remoteChanged) {
        if (blobChanged && writer) await pushImage(st, uid, L, parts);
        return "ok";
      }
      if (localChanged && !remoteChanged) {
        if (writer) await pushImage(st, uid, L, parts);
        return "ok";
      }
      const rec = await readJson(R.rec.id);
      const same = hashRec(rec) === hashOf(canonImg(L));
      if (!writer && localChanged && !same) conflict("remote", canonImg(L), rec.device);
      if (!localChanged || !writer || same) return pull(rec);
      conflict("local", rec.data, rec.device); // edited here and in Drive: this device's version wins
      await pushImage(st, uid, L, parts);
      return "ok";
    }
    return "ok";
  }

  function baseOf(L, parts) {
    return {
      hash: hashOf(canonImg(L)),
      rec: parts.rec ? { fileId: parts.rec.id, version: parts.rec.version } : null,
      blob: parts.blob ? { fileId: parts.blob.id, sig: blobSig(L.blob) } : null,
      thumb: parts.thumb ? { fileId: parts.thumb.id, sig: blobSig(L.thumb) } : null,
    };
  }

  async function pushImage(st, uid, L, parts) {
    const B = st.items[uid] || {};
    const props = (k) => ({ mj: "sync", uid: st.uid, k, img: uid });
    const put = async (fileId, k, name, body) => {
      try { return await rest.upload(fileId || null, fileId ? { name } : { name, parents: [st.folderId], mimeType: body.type, appProperties: props(k) }, body); }
      catch (e) { if (fileId && e?.kind === "notFound") return rest.upload(null, { name, parents: [st.folderId], mimeType: body.type, appProperties: props(k) }, body); throw e; }
    };
    let blob = B.blob, thumb = B.thumb;
    if (L.blob && (!parts.blob || blobSig(L.blob) !== B.blob?.sig)) {
      const f = await put(parts.blob?.id, "blob", `${uid}.${extOf(L.blob.type)}`, L.blob);
      blob = { fileId: f.id, sig: blobSig(L.blob) };
    } else if (parts.blob) blob = { fileId: parts.blob.id, sig: blobSig(L.blob) };
    if (L.thumb && (!parts.thumb || blobSig(L.thumb) !== B.thumb?.sig)) {
      const f = await put(parts.thumb?.id, "thumb", `${uid}.thumb.jpg`, L.thumb);
      thumb = { fileId: f.id, sig: blobSig(L.thumb) };
    } else if (parts.thumb) thumb = { fileId: parts.thumb.id, sig: blobSig(L.thumb) };
    const data = canonImg(L);
    const body = new Blob([JSON.stringify({ format: `${FORMAT}-image`, uid, experiment: st.uid, modified: L.modified || now(), device, data })], { type: "application/json" });
    const recFile = await put(parts.rec?.id, "rec", `${uid}.json`, body); // last: the record marks the image complete
    st.items[uid] = { hash: hashOf(data), rec: { fileId: recFile.id, version: recFile.version }, blob, thumb };
  }

  async function pullImage(st, exp, uid, rec, parts, L) {
    const B = st.items[uid] || {};
    let blob = L?.blob, thumb = L?.thumb;
    const needBlob = parts.blob && (!blob || B.blob?.fileId !== parts.blob.id || (B.blob?.version && parts.blob.version !== B.blob.version));
    if (needBlob) blob = await rest.download(parts.blob.id);
    if (parts.thumb && (!thumb || B.thumb?.fileId !== parts.thumb.id)) thumb = await rest.download(parts.thumb.id);
    const img = { ...rec.data, id: uid, experimentId: exp.id, blob, thumb: thumb || null, modified: rec.modified || 0 };
    if ((await store.putImage(img, { sync: true, ...(L ? { expect: L } : {}) })) === false) return false;
    const back = (store.getImage && (await store.getImage(uid))) || img; // normalised as the next sync will read it
    st.items[uid] = {
      hash: hashOf(canonImg(back)),
      rec: { fileId: parts.rec.id, version: parts.rec.version },
      blob: parts.blob ? { fileId: parts.blob.id, sig: blobSig(blob), version: parts.blob.version } : null,
      thumb: parts.thumb ? { fileId: parts.thumb.id, sig: blobSig(thumb) } : null,
    };
    return true;
  }

  // ---------------------------------------------------------------- single-file shared experiments
  async function localContent(local) {
    const series = await store.listSeries(local.id);
    const imgs = await store.listImages(local.id);
    const ed = canonExpData(local, series);
    return { ed, imgs, series };
  }
  const expHashOf = (ed) => hashOf({ exp: ed.exp, series: ed.series });
  const localContentHash = ({ ed, imgs }) => hashOf({ e: expHashOf(ed),
    i: imgs.map((i) => [i.id, hashOf(canonImg(i)), blobSig(i.blob), blobSig(i.thumb)]).sort((a, b) => a[0].localeCompare(b[0])) });
  const remoteContentHash = (b) => hashOf({ e: expHashOf({ exp: b.exp, series: b.series }),
    i: (b.images || []).map((i) => [i.uid, hashOf(i.data), packedSig(i.blob), packedSig(i.thumb)]).sort((a, b2) => a[0].localeCompare(b2[0])) });
  const baseOfBundle = (b, fileId, version) => ({ fileId, version, hash: remoteContentHash(b), exp: expHashOf({ exp: b.exp, series: b.series }),
    items: itemsOf(b), owner: ownerBase(b) });
  const itemsOf = (b) => Object.fromEntries((b.images || []).map((i) => [i.uid, hashOf(i.data)]));
  /** Hashes of the owner's version that the file derives from: a recipient's edits are the differences with it. */
  const ownerBase = (b) => b.base || { exp: expHashOf({ exp: b.exp, series: b.series }), items: itemsOf(b) };

  async function buildBundle(st, local, { ed, imgs }) {
    const pack = async (blob) => (blob ? { type: blob.type, size: blob.size, b64: await blobToB64(blob) } : null);
    return { format: BUNDLE_FORMAT, version: 1, uid: st.uid, name: local.name, modified: now(), device, role: st.role,
      ...(st.role === "owner" ? {} : { base: st.bundle?.owner || (st.bundle && { exp: st.bundle.exp, items: st.bundle.items }) }), exp: ed.exp, series: ed.series,
      images: await Promise.all(imgs.map(async (i) => ({ uid: i.id, data: canonImg(i), modified: i.modified || 0, blob: await pack(i.blob), thumb: await pack(i.thumb) }))) };
  }
  async function uploadBundle(st, fileId, local, bundle) {
    const body = new Blob([JSON.stringify(bundle)], { type: BUNDLE_MIME });
    const name = `${rest.safeName(local.name)}.motilityj`;
    if (fileId) {
      try { return await rest.upload(fileId, { name }, body); } catch (e) { if (e?.kind !== "notFound" || st.mode === "bundle") throw e; }
    }
    return rest.upload(null, { name, parents: [st.folderId], mimeType: BUNDLE_MIME, appProperties: { mj: "bundle", uid: st.uid } }, body);
  }
  const readBundle = async (fileId) => {
    const b = await readJson(fileId);
    if (b?.format !== BUNDLE_FORMAT) throw Object.assign(new Error("Not a MotilityJ shared experiment."), { kind: "notExperiment" });
    return b;
  };

  /** Owner: (re)writes <name>.motilityj when the experiment's content changed since it was last written. */
  async function writeOwnerBundle(st, local, bundleFile) {
    const content = await localContent(local);
    const h = localContentHash(content);
    if (bundleFile && st.bundle?.fileId === bundleFile.id && st.bundle.hash === h) return;
    // Written by a recipient since this run read it: the next run merges it first.
    if (bundleFile && (await rest.getFile(bundleFile.id, "id,version")).version !== st.bundle?.version) return;
    const bundle = await buildBundle(st, local, content);
    const f = await uploadBundle(st, bundleFile?.id, local, bundle);
    st.bundle = baseOfBundle(bundle, f.id, f.version);
  }

  /** Applies a bundle to the local experiment. localWins: items edited here since `base` keep the local version.
   *  asSync: the writes are synchronised content (recipient), else local edits (owner: its folder sync uploads them). */
  async function applyBundle(st, local, b, base, { localWins, asSync }) {
    const opts = asSync ? { sync: true } : undefined;
    const series = await store.listSeries(local.id);
    const lData = canonExpData(local, series);
    const lExp = expHashOf(lData), rExp = expHashOf({ exp: b.exp, series: b.series });
    // Edited on both sides: the version that is not kept stays available in the sync dialog.
    const lose = (kind, id, name, mine, theirs) => replaced(st, { kind, id, name, at: now(), kept: localWins ? "local" : "remote", device: b.device || "", lost: localWins ? theirs : mine });
    if (base && lExp !== rExp && rExp !== base.exp && lExp !== base.exp) lose("experiment", st.uid, local.name, lData, { exp: b.exp, series: b.series });
    if (lExp !== rExp && rExp !== base?.exp && (!localWins || lExp === base?.exp)) {
      const applied = await applyExp(local, series, { exp: b.exp, series: b.series }, b.modified);
      if (applied && !asSync) { // stamp as a local edit
        const cur = await store.getExperiment(local.id);
        await store.putExperiment(cur);
        local.modified = cur.modified;
      }
    }
    const imgs = new Map((await store.listImages(local.id)).map((i) => [i.id, i]));
    const seen = new Set();
    for (const r of b.images || []) {
      seen.add(r.uid);
      const L = imgs.get(r.uid), rh = hashOf(r.data), bh = base?.items?.[r.uid];
      if (!L) {
        if (bh !== undefined && rh === bh && localWins) continue; // deleted here, unchanged there: stays deleted
        await store.putImage({ ...r.data, id: r.uid, experimentId: local.id, blob: r.blob ? b64ToBlob(r.blob.b64, r.blob.type) : null,
          thumb: r.thumb ? b64ToBlob(r.thumb.b64, r.thumb.type) : null, ...(asSync ? { modified: r.modified || 0 } : {}) }, opts);
        continue;
      }
      const lh = hashOf(canonImg(L));
      const blobDiff = packedSig(r.blob) !== blobSig(L.blob);
      if (lh === rh && !blobDiff) continue;
      if (rh === bh && !blobDiff) continue; // only changed here: keep (a writer sends it back)
      if (bh !== undefined && lh !== bh && lh !== rh) lose("image", r.uid, L.name || r.uid, canonImg(L), r.data);
      if (localWins && bh !== undefined && lh !== bh) continue; // edited here since: this computer's version wins
      await store.putImage({ ...r.data, id: r.uid, experimentId: local.id,
        blob: blobDiff && r.blob ? b64ToBlob(r.blob.b64, r.blob.type) : L.blob, thumb: blobDiff && r.thumb ? b64ToBlob(r.thumb.b64, r.thumb.type) : L.thumb,
        ...(asSync ? { modified: r.modified || 0 } : {}) }, { ...opts, expect: L });
    }
    for (const [uid, L] of imgs) { // in the last version read but not any more: deleted there
      if (seen.has(uid) || base?.items?.[uid] === undefined) continue;
      if (localWins && hashOf(canonImg(L)) !== base.items[uid]) continue; // edited here: an edit beats a deletion
      await store.deleteImage(uid, { ...opts, expect: L });
    }
  }

  /** Owner: merges into the experiment what recipients with edit rights wrote into the shared file. */
  async function mergeBundleEdits(st, local, bundleFile) {
    if (!st.bundle || st.bundle.fileId !== bundleFile.id) { // first look from this device
      const b = await readBundle(bundleFile.id);
      if (b.base) await applyBundle(st, local, b, b.base, { localWins: true, asSync: false }); // last written by a recipient
      else if (b.role !== "owner") { // written by an earlier version of the app: who changed what is not known
        const mine = new Map((await store.listImages(local.id)).map((i) => [i.id, hashOf(canonImg(i))]));
        for (const r of b.images || []) if (mine.has(r.uid) && mine.get(r.uid) !== hashOf(r.data)) {
          replaced(st, { kind: "image", id: r.uid, name: r.data?.name || r.uid, at: now(), kept: "local", device: b.device || "", lost: r.data });
        }
      }
      st.bundle = baseOfBundle(b, bundleFile.id, bundleFile.version);
      if (b.base) st.bundle.hash = ""; // rewritten at the end of this sync
      return;
    }
    if (st.bundle.version === bundleFile.version) return;
    const b = await readBundle(bundleFile.id);
    await applyBundle(st, local, b, st.bundle, { localWins: true, asSync: false }); // nothing to do if this device wrote it
    st.bundle = { ...baseOfBundle(b, bundleFile.id, bundleFile.version), hash: "" }; // rewritten at the end of this sync
  }

  /** Recipient: synchronises an experiment opened from its single shared file. */
  async function syncBundle(st) {
    const f = await rest.getFile(st.bundleId, "id,name,version,trashed,ownedByMe,capabilities(canEdit),appProperties");
    if (f.trashed) { st.error = "The shared experiment was removed from Google Drive."; return "ok"; }
    st.role = f.ownedByMe ? "owner" : f.capabilities?.canEdit ? "writer" : "reader";
    const writer = st.role !== "reader";
    let local = st.expId ? await store.getExperiment(st.expId) : null;
    let b = null;
    if (!local || f.version !== st.bundle?.version) b = await readBundle(st.bundleId);
    if (!local) {
      const id = store.newId();
      local = { ...b.exp, id, uid: st.uid, updated: now(), modified: b.modified || now() };
      await store.putExperiment(local, { sync: true });
      st.expId = id;
      st.bundle = null;
    }
    if (b) {
      await applyBundle(st, local, b, st.bundle, { localWins: writer, asSync: true });
      st.bundle = baseOfBundle(b, f.id, f.version);
    }
    if (!writer) return "ok";
    const cur = await store.getExperiment(local.id);
    const content = await localContent(cur);
    if (st.bundle && localContentHash(content) === st.bundle.hash) return "ok";
    const out = await buildBundle(st, cur, content); // this computer's edits go back into the shared file
    const w = await uploadBundle(st, st.bundleId, cur, out);
    st.bundle = baseOfBundle(out, w.id, w.version);
    return "ok";
  }

  async function writeDoc(st, docFile, out) {
    const body = new Blob([JSON.stringify(out)], { type: "application/json" });
    if (docFile) {
      try { return await rest.upload(docFile.id, {}, body); } catch (e) { if (e?.kind !== "notFound") throw e; }
    }
    return rest.upload(null, { name: EXP_FILE, parents: [st.folderId], mimeType: "application/json", appProperties: { mj: "sync", uid: st.uid, k: "exp" } }, body);
  }

  const listFolder = (id) => rest.list(`${rest.quote(id)} in parents and trashed = false`);
  async function readJson(id) {
    const blob = await rest.download(id);
    return JSON.parse(await blob.text());
  }

  // ---------------------------------------------------------------- all experiments
  async function discover() {
    const parent = await experimentsFolder();
    const folders = await rest.list(`${rest.quote(parent)} in parents and trashed = false and appProperties has { key='mj' and value='sync-folder' }`);
    const locals = await store.listExperiments();
    for (const f of folders) {
      const uid = f.appProperties?.uid;
      if (!uid || states.has(uid)) continue;
      if (f.appProperties?.deleted) continue;
      const here = locals.find((e) => (e.uid ?? e.id) === uid); // e.g. this device's sync state was cleared
      await save(blank(uid, { folderId: f.id, expId: here?.id ?? null }));
    }
  }

  // ---------------------------------------------------------------- shared with me
  async function findInvites() {
    const fields = "id,name,mimeType,appProperties,ownedByMe,sharedWithMeTime,sharingUser(displayName,emailAddress),owners(displayName,emailAddress)";
    const bundles = await rest.list("sharedWithMe and trashed = false and appProperties has { key='mj' and value='bundle' }", { fields });
    const folders = await rest.list("sharedWithMe and trashed = false and appProperties has { key='mj' and value='sync-folder' }", { fields });
    const withBundle = new Set(bundles.map((f) => f.appProperties?.uid));
    const found = [...bundles.map((f) => ({ ...f, kind: "bundle" })), ...folders.filter((f) => !withBundle.has(f.appProperties?.uid)).map((f) => ({ ...f, kind: "folder" }))];
    const known = new Set([...states.values()].flatMap((st) => [st.folderId, st.uid]));
    const dismissed = new Set(global.dismissedInvites || []);
    global.invites = found
      .filter((f) => f.ownedByMe === false && !f.appProperties?.deleted && !known.has(f.id) && !known.has(f.appProperties?.uid) && !dismissed.has(f.id))
      .map((f) => ({
        folderId: f.id, kind: f.kind, uid: f.appProperties?.uid || "", name: f.name.replace(/ \[[^\]]*\]$/, "").replace(/\.motilityj$/, ""),
        from: f.sharingUser?.displayName || f.sharingUser?.emailAddress || f.owners?.[0]?.displayName || f.owners?.[0]?.emailAddress || "",
        at: f.sharedWithMeTime ? Date.parse(f.sharedWithMeTime) : 0,
      }));
  }

  async function runAll() {
    await load();
    const report = { synced: 0, errors: 0 };
    if (global.syncAll) {
      for (const e of await store.listExperiments()) {
        if (![...states.values()].some((s) => s.uid === (e.uid ?? e.id))) await save(blank(e.uid ?? e.id, { expId: e.id }));
      }
    }
    try { await discover(); await findInvites(); } catch (e) {
      if (e?.kind === "notFound") { expFolder = null; rest.resetFolders?.(); }
      if (e?.kind === "auth" || e?.kind === "offline") throw e;
      console.error(e);
    }
    for (const st of [...states.values()]) {
      if (!st.enabled) continue;
      const r = await runOne(st);
      if (r === "error") report.errors++; else report.synced++;
    }
    global.lastSync = now();
    await saveGlobal();
    emit();
    return report;
  }

  async function runOne(st) {
    st.status = "syncing"; st.error = "";
    emit();
    const nConflicts = st.conflicts.length;
    try {
      const r = await syncOne(st);
      if (r === "deleted") return r;
      st.lastSync = now();
      st.status = r === "access" || st.missing ? "access" : r === "pending" ? "pending" : "synced"; // replaced versions are not an error
      void nConflicts;
      await save(st);
      return r;
    } catch (e) {
      st.status = e?.kind === "offline" || e?.kind === "auth" ? "pending" : "error";
      st.error = e?.message || String(e);
      if (e?.kind === "notFound" && st.folderId && !st.shared) { st.folderId = null; st.exp = null; st.items = {}; } // folder deleted in Drive: recreate next time
      await save(st);
      if (e?.kind === "auth" || e?.kind === "offline") throw e;
      return "error";
    }
  }

  /** Runs fn exclusively; a call while a run is going on schedules one more full run after it. */
  function exclusive(fn) {
    if (running) { rerun = true; return running; }
    running = (async () => lock(async () => { await reload(true); return fn(); }))().finally(() => {
      running = null;
      if (rerun) { rerun = false; exclusive(runAll).catch(() => {}); }
    });
    return running;
  }

  return {
    syncAll: () => exclusive(runAll),
    async syncExperiment(uid) {
      await load();
      return exclusive(async () => { const st = states.get(uid); if (st) await runOne(st); return st; });
    },
    isRunning: () => Boolean(running),
    async enable(expId) {
      await load();
      const exp = await store.getExperiment(expId);
      const uid = exp.uid ?? exp.id;
      const st = states.get(uid) ?? blank(uid, { expId });
      st.enabled = true; st.expId = expId; st.status = "pending";
      await save(st);
      return st;
    },
    async disable(uid) {
      await load();
      const st = states.get(uid);
      if (st) { st.enabled = false; st.status = "off"; await save(st); }
    },
    async setSyncAll(on) { await load(); global.syncAll = Boolean(on); global.syncAllChosen = true; await saveGlobal(); emit(); },
    /** "Delete all data" of this browser. Without the states, the missing experiments are not taken as deletions.
     *  Sync all is switched off if something was synchronised, or everything would come back at once. */
    async forgetAll(clear) {
      while (running) await running.catch(() => {});
      return exclusive(async () => {
        const had = states.size > 0;
        for (const uid of [...states.keys()]) await drop(uid);
        if (had) { global.syncAll = false; global.syncAllChosen = true; }
        global.invites = [];
        await saveGlobal();
        await clear();
        rerun = false;
        emit();
        return had;
      });
    },
    async invites() { await load(); return [...(global.invites || [])]; },
    /** Adds an experiment shared with this account and synchronises it. Returns its state. */
    async acceptInvite(folderId) {
      await load();
      const inv = (global.invites || []).find((i) => i.folderId === folderId);
      const st = inv?.kind === "bundle" ? await this.addBundle(folderId) : await this.addShared(folderId);
      global.invites = (global.invites || []).filter((i) => i.folderId !== folderId);
      await saveGlobal();
      await exclusive(async () => { const cur = states.get(st.uid); if (cur) await runOne(cur); });
      emit();
      return states.get(st.uid) ?? st;
    },
    async dismissInvite(folderId) {
      await load();
      global.invites = (global.invites || []).filter((i) => i.folderId !== folderId);
      global.dismissedInvites = [...new Set([...(global.dismissedInvites || []), folderId])].slice(-200);
      await saveGlobal();
      emit();
    },
    async getGlobal() { await load(); return { ...global }; },
    async states() { await load(); return [...states.values()]; },
    async state(uid) { await load(); return states.get(uid) ?? null; },
    async stateOfExperiment(exp) { await load(); return states.get(exp.uid ?? exp.id) ?? null; },
    onChange(cb) { listeners.add(cb); return () => listeners.delete(cb); },
    async markPending(expId) {
      await load();
      for (const st of states.values()) if (st.expId === expId && st.enabled && st.status !== "conflict" && st.status !== "syncing") { st.status = "pending"; await save(st); }
    },
    /** Adds an experiment opened from its single shared file (picked with the Google Picker, or announced). */
    async addBundle(fileId) {
      await load();
      const f = await rest.getFile(fileId, "id,name,mimeType,appProperties,ownedByMe,capabilities(canEdit)");
      const uid = f.appProperties?.uid;
      if (!uid || f.appProperties?.mj !== "bundle") throw Object.assign(new Error("not-bundle"), { kind: "notExperiment" });
      const existing = states.get(uid);
      if (existing && existing.mode !== "bundle" && existing.role === "owner") return existing; // my own experiment
      if (existing) { existing.enabled = true; existing.mode = "bundle"; existing.bundleId = fileId; await save(existing); return existing; }
      const st = blank(uid, { mode: "bundle", bundleId: fileId, shared: true, role: f.ownedByMe ? "owner" : f.capabilities?.canEdit ? "writer" : "reader" });
      await save(st);
      return st;
    },
    /** Owner: makes sure the single shared file exists (and is up to date) before giving out the link. */
    async prepareShare(uid) {
      await load();
      const st = states.get(uid);
      if (!st || st.role !== "owner") return st ?? null;
      if (!st.shareBundle) { st.shareBundle = true; await save(st); }
      await exclusive(async () => { const cur = states.get(uid); if (cur) await runOne(cur); });
      return states.get(uid);
    },
    /** Adds an experiment folder picked with the Google Picker (shared by someone else, or own). */
    async addShared(folderId) {
      await load();
      const known = [...states.values()].find((s) => s.folderId === folderId);
      if (known) { known.enabled = true; await save(known); return known; }
      const f = await rest.getFile(folderId, "id,name,mimeType,appProperties,ownedByMe,capabilities(canEdit)");
      if (f.mimeType && f.mimeType !== rest.FOLDER_MIME) throw Object.assign(new Error("not-folder"), { kind: "notExperiment" });
      let uid = f.appProperties?.uid;
      if (!uid) {
        const docs = await rest.list(`${rest.quote(folderId)} in parents and trashed = false and name = ${rest.quote(EXP_FILE)}`);
        if (docs[0]) uid = (await readJson(docs[0].id)).uid;
      }
      if (!uid) {
        const st = blank(`folder:${folderId}`, { folderId, shared: true, role: f.capabilities?.canEdit ? "writer" : "reader", status: "access", missing: 1 });
        await save(st);
        return st;
      }
      const existing = states.get(uid) ?? states.get(`folder:${folderId}`);
      if (existing && existing.uid !== uid) await drop(existing.uid);
      if (existing && existing.uid === uid) { existing.enabled = true; existing.folderId = folderId; await save(existing); return existing; }
      const st = blank(uid, { folderId, shared: !f.ownedByMe, role: f.ownedByMe ? "owner" : f.capabilities?.canEdit ? "writer" : "reader" });
      await save(st);
      return st;
    },
    async share(uid, email, role, message = "") {
      await load();
      const st = states.get(uid);
      if (!st?.folderId) throw Object.assign(new Error("not-synced"), { kind: "notSynced" });
      if (!st.shareBundle) { st.shareBundle = true; await save(st); }
      return rest.createPermission(st.folderId, { type: "user", role: role === "writer" ? "writer" : "reader", emailAddress: email }, { sendNotificationEmail: true, emailMessage: message });
    },
    async listShares(uid) {
      await load();
      const st = states.get(uid);
      return st?.folderId ? rest.listPermissions(st.folderId) : [];
    },
    async unshare(uid, permissionId) {
      await load();
      const st = states.get(uid);
      if (st?.folderId) await rest.deletePermission(st.folderId, permissionId);
    },
    /** Applies a version that lost a conflict as a new local edit (it is sent on the next sync). */
    async restoreConflict(uid, index) {
      await load();
      const st = states.get(uid);
      const c = st?.conflicts[index];
      if (!c) return;
      if (c.kind === "image") {
        const cur = (await store.listImages(st.expId)).find((i) => i.id === c.id);
        if (cur) await store.putImage({ ...c.lost, id: cur.id, experimentId: cur.experimentId, blob: cur.blob, thumb: cur.thumb });
      } else {
        const exp = await store.getExperiment(st.expId);
        if (exp) {
          const { id, uid: u, updated } = exp;
          await store.putExperiment({ ...c.lost.exp, id, uid: u, updated });
          const series = await store.listSeries(id);
          for (const s of series) if (!c.lost.series.some((x) => x.id === s.id)) await store.deleteSeries(s.id);
          for (const s of c.lost.series) await store.putSeries({ ...s, experimentId: id });
        }
      }
      st.conflicts.splice(index, 1);
      st.status = "pending";
      await save(st);
    },
    async dismissConflicts(uid) {
      await load();
      const st = states.get(uid);
      if (!st) return;
      st.conflicts = [];
      if (st.status === "conflict") st.status = "synced";
      await save(st);
    },
    async forget(uid) { await load(); await drop(uid); },
  };
}

// ------------------------------------------------------------------ in-memory store (tests and tools)
/** A local store adapter keeping everything in memory: one simulated device. */
export function memoryStore() {
  const m = { experiments: new Map(), images: new Map(), series: new Map(), states: new Map(), global: null, settings: {} };
  let n = 0;
  const clone = (x) => (x ? { ...x } : x);
  const asExpected = (cur, opts) => !opts?.expect || cur?.modified === opts.expect.modified;
  const stampIt = (rec, opts) => { if (!opts?.sync) rec.modified = Date.now() + (n++) * 1e-3; return rec; };
  return {
    _m: m,
    newId: () => `id-${Math.random().toString(36).slice(2)}-${++n}`,
    listExperiments: async () => [...m.experiments.values()].map(clone),
    getExperiment: async (id) => clone(m.experiments.get(id)),
    putExperiment: async (e, opts) => { if (!asExpected(m.experiments.get(e.id), opts)) return false; e.uid ??= e.id; m.experiments.set(e.id, stampIt({ ...e }, opts)); e.modified = m.experiments.get(e.id).modified; },
    deleteExperiment: async (id) => {
      m.experiments.delete(id);
      for (const [k, v] of m.images) if (v.experimentId === id) m.images.delete(k);
      for (const [k, v] of m.series) if (v.experimentId === id) m.series.delete(k);
    },
    listImages: async (expId) => [...m.images.values()].filter((i) => i.experimentId === expId).map(clone),
    getImage: async (id) => clone(m.images.get(id)),
    putImage: async (img, opts) => { if (!asExpected(m.images.get(img.id), opts)) return false; m.images.set(img.id, stampIt({ ...img }, opts)); },
    deleteImage: async (id, opts) => { if (!asExpected(m.images.get(id), opts)) return false; m.images.delete(id); },
    listSeries: async (expId) => [...m.series.values()].filter((s) => s.experimentId === expId).map(clone),
    putSeries: async (s, opts) => { m.series.set(s.id, stampIt({ ...s }, opts)); },
    deleteSeries: async (id) => { m.series.delete(id); },
    getSettings: async () => m.settings,
    mergeRuleSets: async () => {},
    loadStates: async () => [...m.states.values()].map((s) => structuredClone(s)),
    saveState: async (s) => { m.states.set(s.uid, structuredClone(s)); },
    removeState: async (uid) => { m.states.delete(uid); },
    loadGlobal: async () => m.global,
    saveGlobal: async (g) => { m.global = { ...g }; },
  };
}
