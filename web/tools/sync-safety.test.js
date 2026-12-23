// No work is lost when experiments are synchronised or shared: simulated computers against the fake Drive.
// Run with: node web/tools/run_tests.mjs
import * as drive from "../js/drive.js";
import { createSyncEngine, memoryStore } from "../js/sync.js";
import { FakeDrive, fakeGis } from "./drive-fake.js";

const jpeg = (n) => new Blob([new Uint8Array([255, 216, n])], { type: "image/jpeg" });

export async function runTests() {
  const results = [];
  const is = (name, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); results.push({ name, ok: g === w, got: g, want: w }); };
  const test = async (name, fn) => { try { await fn(); } catch (e) { results.push({ name, ok: false, got: e.stack || String(e), want: "no error" }); } };

  const computer = (store, device, lock) => createSyncEngine({ rest: drive.rest, store, device, lock });
  /** Computers A and B of the same user with one experiment of n images, synchronised. */
  async function setup(n = 2) {
    const fd = new FakeDrive();
    drive._setTestHooks({ clientId: "test", fetch: fd.fetch, gis: fakeGis(fd), sleep: async () => {}, isOnline: () => true });
    await drive.connect();
    const a = memoryStore(), b = memoryStore();
    const A = computer(a, "Windows"), B = computer(b, "Windows");
    await a.putExperiment({ id: "eA", name: "X", created: 1, updated: 1, meta: {} });
    for (let i = 1; i <= n; i++) await a.putImage({ id: `img${i}`, experimentId: "eA", name: `p${i}`, blob: jpeg(i), thumb: jpeg(i), meta: {}, notes: "", result: { areaPx: 100 } });
    await A.syncAll();
    await B.syncAll();
    return { fd, a, b, A, B };
  }
  const expOf = async (d) => (await d.listExperiments())[0];
  const imgs = async (d) => { const e = await expOf(d); return e ? (await d.listImages(e.id)).sort((x, y) => x.id.localeCompare(y.id, undefined, { numeric: true })) : null; };
  const notes = async (d) => (await imgs(d))?.map((i) => i.notes) ?? null;
  const edit = async (d, k, text) => d.putImage({ ...(await imgs(d))[k], notes: text });
  const lost = async (E) => ((await E.state("eA"))?.conflicts || []).map((c) => c.lost.notes ?? c.lost.exp?.name);
  const wipe = (d) => async () => { for (const k of ["experiments", "images", "series"]) d._m[k].clear(); };

  await test("delete all data", async () => {
    const { a, b, A, B } = await setup();
    is("delete all data: says that something was synchronised", await A.forgetAll(wipe(a)), true);
    is("delete all data: automatic sync switched off here", (await A.getGlobal()).syncAll, false);
    await B.syncAll();
    is("delete all data: the other computer keeps everything", (await imgs(b))?.length, 2);
    is("delete all data: gone here", await imgs(a), null);
    await A.syncAll();
    is("delete all data: Sync now brings it back", (await imgs(a))?.length, 2);
  });

  await test("delete all data, second tab", async () => {
    const { a, b, A, B } = await setup();
    const tab2 = computer(a, "Windows");
    await tab2.states();
    await A.forgetAll(wipe(a));
    await tab2.syncAll();
    await B.syncAll();
    is("delete all data: another open tab does not delete the experiments from Drive", (await imgs(b))?.length, 2);
  });

  await test("folder in the trash", async () => {
    const { fd, a, b, A, B } = await setup();
    const mine = [...fd.files.values()].filter((f) => f.appProperties.uid === "eA");
    for (const f of mine) f.trashed = true;
    for (const E of [A, B, A, B]) await E.syncAll();
    is("folder trashed in Drive: nothing is deleted locally", [(await imgs(a)).length, (await imgs(b)).length], [2, 2]);
    const st = await A.state("eA");
    is("folder trashed in Drive: the experiment says so", [st.status, /trash/.test(st.error)], ["error", true]);
    for (const f of mine) f.trashed = false;
    await edit(a, 0, "after");
    await A.syncAll(); await B.syncAll();
    is("folder restored: synchronises again", [(await A.state("eA")).status, await notes(b)], ["synced", ["after", ""]]);
  });

  await test("image files removed by hand", async () => {
    const { fd, a, b, A, B } = await setup();
    for (const f of fd.files.values()) if (f.appProperties.img === "img1") f.trashed = true;
    await A.syncAll();
    is("image files removed from Drive by hand: kept here, waiting", [(await imgs(a)).length, (await A.state("eA")).status], [2, "pending"]);
    await A.syncAll(); await B.syncAll(); await B.syncAll();
    is("…and uploaded again by the next run", [(await imgs(a)).length, (await imgs(b)).length, (await A.state("eA")).status], [2, 2, "synced"]);
    await a.deleteImage("img2");
    await A.syncAll(); await B.syncAll();
    is("a deletion made in MotilityJ still arrives", (await imgs(b)).map((i) => i.id), ["img1"]);
  });

  await test("experiment deleted elsewhere", async () => {
    const { a, b, A, B } = await setup();
    await edit(b, 0, "B work");
    await a.deleteExperiment("eA");
    await A.syncAll(); await B.syncAll();
    is("experiment deleted elsewhere: edited images are kept", await notes(b), ["B work", ""]);
    await A.syncAll();
    is("…and the experiment comes back for everyone", await notes(a), ["B work", ""]);
    const N = memoryStore();
    await computer(N, "New").syncAll();
    is("…also on a new computer", await notes(N), ["B work", ""]);
    await b.deleteExperiment((await expOf(b)).id);
    await B.syncAll(); await A.syncAll();
    is("experiment deleted and not edited elsewhere: deleted", await imgs(a), null);
  });

  await test("edit while downloading", async () => {
    const { fd, a, b, A, B } = await setup();
    await edit(a, 1, "A2");
    await A.syncAll();
    const get = drive.rest.download;
    let once = false;
    drive.rest.download = async (id) => {
      const r = await get(id);
      if (!once && fd.files.get(id).name === "img2.json") { once = true; await edit(b, 1, "typed during the sync"); }
      return r;
    };
    try { await B.syncAll(); } finally { drive.rest.download = get; }
    is("edited while downloading: the edit stays", await notes(b), ["", "typed during the sync"]);
    await B.syncAll(); await A.syncAll();
    is("…is sent by the next run", await notes(a), ["", "typed during the sync"]);
    is("…and the version it replaced can be restored", await lost(B), ["A2"]);
  });

  await test("experiment edited during a run", async () => {
    const { a, b, A, B } = await setup();
    await edit(a, 0, "x");
    await A.syncAll();
    const put = b.putImage;
    b.putImage = async (...args) => { b.putImage = put; await b.putExperiment({ ...(await expOf(b)), name: "Renamed" }); return put(...args); };
    await B.syncAll(); await B.syncAll(); await A.syncAll();
    is("experiment renamed while its images are synchronised: sent by the next run", [(await expOf(a)).name, (await expOf(b)).name], ["Renamed", "Renamed"]);
  });

  await test("many replaced versions", async () => {
    const { a, b, A, B } = await setup(25);
    for (let i = 0; i < 25; i++) { await edit(a, i, `A${i}`); await edit(b, i, `B${i}`); }
    await A.syncAll(); await B.syncAll();
    is("25 images edited on both computers: every replaced version is kept", (await lost(B)).length, 25);
    for (let k = 0; k < 8; k++) { await edit(a, 0, `a${k}`); await edit(b, 0, `b${k}`); await A.syncAll(); await B.syncAll(); await A.syncAll(); }
    is("…the last 5 of one image", (await B.state("eA")).conflicts.filter((c) => c.id === "img1").length, 5);
  });

  await test("two tabs", async () => {
    const { fd, a } = await setup(1);
    let queue = Promise.resolve();
    const lock = (fn) => { const r = queue.then(fn); queue = r.catch(() => {}); return r; };
    const T1 = computer(a, "Windows", lock), T2 = computer(a, "Windows", lock);
    await T2.states();
    await a.putImage({ id: "z", experimentId: "eA", name: "z", blob: jpeg(9), thumb: jpeg(9), meta: {}, notes: "" });
    await Promise.all([T1.syncAll(), T2.syncAll()]);
    is("two tabs at once: each file is uploaded once", [...fd.files.values()].filter((f) => f.appProperties.img === "z").length, 3);
  });

  // ---------------------------------------------------------------- single shared file
  const fileOf = (fd) => [...fd.files.values()].find((f) => f.appProperties.mj === "bundle");
  const asColleague = (fd, canEdit = true) => { const f = fileOf(fd); f.ownedByMe = false; f.capabilities = { canEdit }; fd.visible = (x) => x.id === f.id; };
  const asOwner = (fd) => { const f = fileOf(fd); delete f.ownedByMe; delete f.capabilities; fd.visible = null; };
  /** Owner A and a colleague R who opened the shared file; both on the same operating system. */
  async function shared(canEdit = true) {
    const { fd, a, A } = await setup();
    await A.prepareShare("eA");
    asColleague(fd, canEdit);
    const r = memoryStore(), R = computer(r, "Windows");
    await R.addBundle(fileOf(fd).id);
    await R.syncExperiment("eA");
    return { fd, a, A, r, R,
      syncR: async () => { asColleague(fd, canEdit); await R.syncAll(); asOwner(fd); },
      syncA: async (E = A) => { asOwner(fd); await E.syncAll(); } };
  }

  await test("same operating system", async () => {
    const { a, r, syncA, syncR } = await shared();
    await edit(r, 0, "colleague");
    await syncR(); await syncA(); await syncR();
    is("shared: edits arrive when both use the same operating system", [await notes(a), await notes(r)], [["colleague", ""], ["colleague", ""]]);
  });

  await test("shared, both edit", async () => {
    const { a, A, r, syncA, syncR } = await shared();
    await edit(r, 0, "colleague");
    await edit(a, 0, "owner");
    await syncR(); await syncA(); await syncR();
    is("shared, same image edited by both: the owner's stays", [await notes(a), await notes(r)], [["owner", ""], ["owner", ""]]);
    is("…and the colleague's can be restored", await lost(A), ["colleague"]);
  });

  await test("owner's second computer", async () => {
    const { a, r, syncA, syncR } = await shared();
    await edit(r, 0, "colleague");
    await syncR();
    await edit(r, 1, "second"); // two edits of the colleague before the owner looks
    await syncR();
    const c = memoryStore(), C = computer(c, "Linux");
    await syncA(C); await syncA(C); await syncA(); await syncR();
    is("shared: a new computer of the owner does not discard the colleague's edits", [await notes(c), await notes(a), await notes(r)], Array(3).fill(["colleague", "second"]));
  });

  await test("written during the owner's run", async () => {
    const { fd, a, A, r, syncA, syncR } = await shared();
    await edit(a, 1, "owner");
    const up = drive.rest.upload;
    drive.rest.upload = async (...args) => { drive.rest.upload = up; await edit(r, 0, "colleague"); await syncR(); return up(...args); };
    try { await syncA(); } finally { drive.rest.upload = up; }
    asOwner(fd);
    await A.syncAll(); await syncR();
    is("shared: written by the colleague during the owner's run: merged", [await notes(a), await notes(r)], [["colleague", "owner"], ["colleague", "owner"]]);
  });

  await test("reader", async () => {
    const { a, r, R, syncA, syncR } = await shared(false);
    await edit(r, 0, "scribble");
    await edit(a, 0, "owner");
    await syncA(); await syncR();
    is("shared read-only: the owner's version is shown, the reader's can be restored", [await notes(r), await lost(R)], [["owner", ""], ["scribble"]]);
  });

  return { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
