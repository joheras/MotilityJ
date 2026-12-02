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
//   engine.invites()                       -> experiments shared with this account that are not here yet
//   engine.acceptInvite(folderId) / engine.dismissInvite(folderId)
// Sync all is ON by default (global.syncAll): connecting Google Drive synchronises every experiment of this
// browser and brings the ones of the user's other computers, without pressing anything. It can be turned off.
// Shared experiments: every full sync looks for MotilityJ experiment folders shared with this account
// (sharedWithMe; drive.file lets the app see files created by MotilityJ, also in other people's Drive) that
// are not added yet, and lists them as invitations (global.invites) for the UI to announce.
//   engine.share(uid, email, role, message) / engine.listShares(uid) / engine.unshare(uid, permissionId)
//   engine.restoreConflict(uid, index) / engine.dismissConflicts(uid)
//   engine.markPending(expId)
//
// store adapter: listExperiments, getExperiment, putExperiment(exp, {sync}), deleteExperiment(id, {sync}), listImages,
//   putImage(img, {sync}), deleteImage(id, {sync}), listSeries, putSeries(s, {sync}), deleteSeries(id, {sync}), newId,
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
const MAX_REPLACED = 20;
const extOf = (type) => (/png/.test(type) ? "png" : /webp/.test(type) ? "webp" : "jpg");
const lastEdit = (exp, series) => Math.max(exp?.modified || 0, ...series.map((s) => s.modified || 0));

// ------------------------------------------------------------------ engine
export function createSyncEngine({ rest, store, device = "browser", now = () => Date.now() }) {
  // Canonical (normalised, JSON-safe) content: what is hashed, uploaded and compared on every device.
  const normImg = store.normalizeImage || ((x) => x);
  const normExp = store.normalizeExperiment || ((x) => x);
  const canonImg = (img) => { const d = json(strip(img)); return strip(json(normImg(d) || d)); };
  const canonExpData = (exp, series) => {
    const d = experimentData(exp, series);
    const e = json(d.exp);
    return { exp: strip(json(normExp(e) || e)), series: json(d.series) };
  };
  const replaced = (st, entry) => { st.conflicts.push(entry); if (st.conflicts.length > MAX_REPLACED) st.conflicts.splice(0, st.conflicts.length - MAX_REPLACED); };
  let states = null; // Map uid -> state
  let global = null;
  let expFolder = null;
  const listeners = new Set();
  let running = null, rerun = false;

  async function load() {
    if (states) return;
    states = new Map((await store.loadStates()).map((s) => [s.uid, s]));
    global = { syncAll: true, lastSync: 0, invites: [], dismissedInvites: [], ...(await store.loadGlobal() || {}) };
    // Sync all became the default: turn it on unless the user switched it off on purpose.
    if (!global.syncAllChosen) global.syncAll = true;
  }
  const emit = () => { for (const cb of listeners) { try { cb(); } catch (e) { console.error(e); } } };
  async function save(st) { states.set(st.uid, st); await store.saveState(st); emit(); }
  async function drop(uid) { states.delete(uid); await store.removeState(uid); emit(); }
  const blank = (uid, extra) => ({ uid, expId: null, enabled: true, folderId: null, role: "owner", shared: false,
    status: "pending", error: "", lastSync: 0, exp: null, items: {}, tombstones: {}, conflicts: [], missing: 0, ...extra });

  async function experimentsFolder() {
    if (!expFolder) expFolder = await rest.folder(FOLDER, await rest.root());
    return expFolder;
  }

  // ---------------------------------------------------------------- one experiment
  async function syncOne(st) {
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
    const docFile = files.find((f) => f.appProperties?.k === "exp");
    let doc = null; // remote experiment.json, read only when it changed since the base
    if (docFile && (!st.exp || st.exp.version !== docFile.version || st.exp.fileId !== docFile.id)) doc = await readJson(docFile.id);
    if (!docFile && !local) { st.status = "access"; st.missing = 1; return "access"; } // shared folder whose files the app cannot see yet

    if (doc?.deleted) {
      const edited = local && st.role !== "reader" && hashOf(await localExpData(local)) !== st.exp?.hash;
      if (!edited) {
        if (local) await store.deleteExperiment(local.id, { sync: true });
        await drop(st.uid);
        return "deleted";
      }
      doc = { ...doc, deleted: false }; // edited here after it was deleted elsewhere: an edit beats a deletion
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

    let docDirty = !docFile;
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
    if (remoteChanged && (!localChanged || !writer)) {
      await applyExp(local, series, remoteData, doc.modified);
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
      st.exp = { fileId: docFile.id, version: docFile.version, hash: writer ? hashOf(finalData) : (remoteData ? hashOf(remoteData) : st.exp?.hash) };
    }
    st.pending = pending;
    return pending ? "pending" : "ok";
  }

  async function localExpData(local) { return canonExpData(local, await store.listSeries(local.id)); }

  async function applyExp(local, series, remote, modified) {
    const { id, uid, updated } = local;
    for (const k of Object.keys(local)) delete local[k];
    Object.assign(local, remote.exp, { id, uid, updated: now(), modified: modified || now() });
    await store.putExperiment(local, { sync: true });
    const want = new Map(remote.series.map((s) => [s.id, s]));
    for (const s of series) if (!want.has(s.id)) await store.deleteSeries(s.id, { sync: true });
    for (const s of remote.series) {
      const cur = series.find((x) => x.id === s.id);
      if (!cur || hashOf(strip0(cur)) !== hashOf(s)) await store.putSeries({ ...s, experimentId: id, modified: modified || 0 }, { sync: true });
    }
    void updated;
  }

  async function syncImage(st, exp, uid, L, R, B, parts, tombs, writer) {
    const conflict = (kept, lost, otherDevice) => replaced(st, { kind: "image", id: uid, name: (L?.name || lost?.name || uid), at: now(), kept, device: otherDevice || "", lost });
    const hashRec = (rec) => hashOf(canonImg(rec.data));

    if (L && !B) {
      if (R) { // the same image on both sides without a base (e.g. sync re-enabled): adopt, or this device's version
        const rec = await readJson(R.rec.id);
        if (hashRec(rec) === hashOf(canonImg(L))) { st.items[uid] = baseOf(L, parts); return "ok"; }
        if (!writer) { await pullImage(st, exp, uid, rec, parts, L); return "ok"; }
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
      await store.deleteImage(uid, { sync: true });
      delete st.items[uid];
      return "ok";
    }
    if (!L && B) { // deleted on this device
      if (R && R.rec.version !== B.rec?.version) { // edited elsewhere since: an edit beats a deletion
        const rec = await readJson(R.rec.id);
        await pullImage(st, exp, uid, rec, parts, null);
        return "ok";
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
      if (!localChanged || !writer || hashRec(rec) === hashOf(canonImg(L))) { await pullImage(st, exp, uid, rec, parts, L); return "ok"; }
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
    await store.putImage(img, { sync: true });
    const back = (store.getImage && (await store.getImage(uid))) || img; // normalised as the next sync will read it
    st.items[uid] = {
      hash: hashOf(canonImg(back)),
      rec: { fileId: parts.rec.id, version: parts.rec.version },
      blob: parts.blob ? { fileId: parts.blob.id, sig: blobSig(blob), version: parts.blob.version } : null,
      thumb: parts.thumb ? { fileId: parts.thumb.id, sig: blobSig(thumb) } : null,
    };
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
    const found = await rest.list("sharedWithMe and trashed = false and appProperties has { key='mj' and value='sync-folder' }",
      { fields: "id,name,mimeType,appProperties,ownedByMe,sharedWithMeTime,sharingUser(displayName,emailAddress),owners(displayName,emailAddress)" });
    const known = new Set([...states.values()].flatMap((st) => [st.folderId, st.uid]));
    const dismissed = new Set(global.dismissedInvites || []);
    global.invites = found
      .filter((f) => f.ownedByMe === false && !f.appProperties?.deleted && !known.has(f.id) && !known.has(f.appProperties?.uid) && !dismissed.has(f.id))
      .map((f) => ({
        folderId: f.id, uid: f.appProperties?.uid || "", name: f.name.replace(/ \[[^\]]*\]$/, ""),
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
    await store.saveGlobal(global);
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
    running = (async () => fn())().finally(() => {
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
    async setSyncAll(on) { await load(); global.syncAll = Boolean(on); global.syncAllChosen = true; await store.saveGlobal(global); emit(); },
    async invites() { await load(); return [...(global.invites || [])]; },
    /** Adds an experiment shared with this account and synchronises it. Returns its state. */
    async acceptInvite(folderId) {
      await load();
      const st = await this.addShared(folderId);
      global.invites = (global.invites || []).filter((i) => i.folderId !== folderId);
      await store.saveGlobal(global);
      await exclusive(async () => { const cur = states.get(st.uid); if (cur) await runOne(cur); });
      emit();
      return states.get(st.uid) ?? st;
    },
    async dismissInvite(folderId) {
      await load();
      global.invites = (global.invites || []).filter((i) => i.folderId !== folderId);
      global.dismissedInvites = [...new Set([...(global.dismissedInvites || []), folderId])].slice(-200);
      await store.saveGlobal(global);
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
  const stampIt = (rec, opts) => { if (!opts?.sync) rec.modified = Date.now() + (n++) * 1e-3; return rec; };
  return {
    _m: m,
    newId: () => `id-${Math.random().toString(36).slice(2)}-${++n}`,
    listExperiments: async () => [...m.experiments.values()].map(clone),
    getExperiment: async (id) => clone(m.experiments.get(id)),
    putExperiment: async (e, opts) => { e.uid ??= e.id; m.experiments.set(e.id, stampIt({ ...e }, opts)); e.modified = m.experiments.get(e.id).modified; },
    deleteExperiment: async (id) => {
      m.experiments.delete(id);
      for (const [k, v] of m.images) if (v.experimentId === id) m.images.delete(k);
      for (const [k, v] of m.series) if (v.experimentId === id) m.series.delete(k);
    },
    listImages: async (expId) => [...m.images.values()].filter((i) => i.experimentId === expId).map(clone),
    getImage: async (id) => clone(m.images.get(id)),
    putImage: async (img, opts) => { m.images.set(img.id, stampIt({ ...img }, opts)); },
    deleteImage: async (id) => { m.images.delete(id); },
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
