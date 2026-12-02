// UI of Drive synchronisation and sharing (engine: js/sync.js, wiring: js/sync-app.js). Hidden unless Google
// Drive is configured. Pieces: syncChip(exp) (status badge on cards and on the experiment page; opens the
// experiment's sync dialog), syncPanelButton() (experiments page: sync all, sync now, open shared experiment),
// readOnlyNote(exp) (experiment page) and syncDeleteNote(exp) (extra text for the delete confirmation).
import { connectDrive } from "./drive-ui.js";
import * as drive from "./drive.js";
import { h } from "./dom.js";
import { t } from "./i18n.js";
import { pickBundle, pickerConfigured, pickFilesIn } from "./picker.js";
import { enableSync, engine, isSyncing, lastSyncError, onSyncChange, shareLink, syncAvailable, syncNow } from "./sync-app.js";
import { busy, confirmDialog, idle, modal, showError, toast } from "./ui.js";

const ICON = { synced: "☁✓", pending: "☁…", syncing: "⟳", conflict: "☁!", error: "☁✕", access: "☁🔒", off: "☁" };
const emailOk = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

function when(ms) {
  if (!ms) return t("syncNever");
  const d = new Date(ms);
  const sameDay = new Date().toDateString() === d.toDateString();
  return t("syncLast", { when: sameDay ? d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) });
}

const statusOf = (st) => (!st || !st.enabled ? "off" : st.status === "syncing" || isSyncing() && st.status === "pending" ? st.status : st.status || "pending");

/** Status badge of one experiment (☁ Synced / Pending / Conflict / Error…); click opens its sync dialog. */
export function syncChip(exp, { onChange = null, compact = false } = {}) {
  if (!syncAvailable()) return null;
  const el = h("button", { type: "button", class: "small sync-chip", onclick: (e) => { e.preventDefault(); e.stopPropagation(); syncDialog(exp).then(() => onChange?.()); } });
  const paint = async () => {
    const st = await engine.stateOfExperiment(exp);
    const s = statusOf(st);
    el.dataset.status = s;
    const ro = st?.enabled && st.role === "reader";
    el.replaceChildren(...[h("span", { "aria-hidden": "true" }, ICON[s] || "☁"), // (replaceChildren would print null)
      compact && s === "off" ? null : h("span", { class: "sync-chip-label" }, " ", t(`syncShort_${s}`)),
      ro ? h("span", { class: "sync-ro" }, " · ", t("syncReadOnly")) : null].filter(Boolean));
    el.title = [t(`sync_${s}`), st?.lastSync ? when(st.lastSync) : "", st?.error && s === "error" ? st.error : "", ro ? t("syncReadOnlyHint") : ""].filter(Boolean).join("\n");
    el.setAttribute("aria-label", `${t("syncTitle")}: ${t(`sync_${s}`)}`);
  };
  paint();
  const off = onSyncChange(() => { if (!el.isConnected && el.dataset.status) { off(); return; } paint(); });
  return el;
}

/** Note shown on the experiment page of an experiment shared with this user as a reader. */
export function readOnlyNote(exp) {
  if (!syncAvailable()) return null;
  const box = h("p", { class: "sync-readonly-note", hidden: true }, "🔒 ", t("syncReadOnlyHint"));
  engine.stateOfExperiment(exp).then((st) => { box.hidden = !(st?.enabled && st.role === "reader"); });
  return box;
}

/** Extra sentence for "Delete experiment?" when the experiment is synchronised. */
export async function syncDeleteNote(exp) {
  if (!syncAvailable()) return "";
  const st = await engine.stateOfExperiment(exp);
  return st?.enabled && st.role === "owner" && st.folderId ? t("syncDeleteNote") : "";
}

async function runSync(fn = () => syncNow()) {
  try {
    const r = await fn();
    if (r?.errors) toast(t("syncDoneErrors", { n: r.errors }), "error");
    else toast(t("syncDone"), "ok");
  } catch (e) { showError(e); }
}

// ------------------------------------------------------------------ experiment dialog
export function syncDialog(exp) {
  let off = null;
  return modal((close) => {
    const body = h("div", { class: "sync-dialog" });
    const done = () => { off?.(); close(null); };
    const draw = async () => {
      const st = await engine.stateOfExperiment(exp);
      const s = statusOf(st);
      const on = Boolean(st?.enabled);
      const writer = st?.role !== "reader";
      const toggle = h("input", { type: "checkbox", checked: on, disabled: isSyncing(),
        onchange: async () => {
          if (toggle.checked) await runSync(() => enableSync(exp));
          else if (await confirmDialog(t("syncStopConfirm", { name: exp.name }), { ok: t("syncStop") })) { await engine.disable(exp.uid ?? exp.id); toast(t("syncStopped")); }
          draw();
        } });
      const parts = [
        h("h2", null, t("syncTitle")),
        h("label", { class: "check" }, toggle, h("span", null, t("syncThis"))),
        h("p", { class: "muted small" }, t("syncThisHint")),
      ];
      if (on) {
        parts.push(h("p", { class: ["sync-status", `sync-${s}`] }, h("b", null, ICON[s], " ", t(`sync_${s}`)), h("br"), h("span", { class: "muted small" }, when(st.lastSync)),
          st.error && s === "error" ? h("span", { class: "error small" }, h("br"), t("syncErrorLabel", { msg: st.error })) : null));
        if (st.shared) parts.push(h("p", { class: "small" }, writer ? t("syncWriter") : [h("span", { class: "tag" }, t("syncReadOnly")), " ", t("syncReadOnlyHint")]));
        if (s === "access") parts.push(accessBox(st, draw));
        if (st.conflicts?.length) parts.push(conflictsBox(st, draw));
        if (st.folderId && st.role === "owner") parts.push(h("p", { class: "small" }, h("button", { type: "button", class: "link", onclick: () => { done(); shareDialog(exp); } }, "👥 ", t("shareOpen"))));
        else if (st.folderId && st.shared) parts.push(h("p", { class: "muted small" }, t("shareNeedsOwner")));
      }
      parts.push(h("div", { class: "actions dialog-actions" },
        on ? h("button", { type: "button", disabled: isSyncing(), onclick: () => runSync() }, "⟳ ", t("syncNow")) : null,
        h("button", { type: "button", class: "primary", onclick: done }, t("ok"))));
      body.replaceChildren(...parts);
    };
    off = onSyncChange(() => { if (body.isConnected) draw(); });
    draw();
    return body;
  }).finally(() => off?.());
}

function accessBox(st, redraw) {
  return h("div", { class: "sync-box" },
    st.missing > 0 && st.expId ? h("p", { class: "small" }, t("syncMissing", { n: st.missing })) : null,
    h("p", { class: "small" }, t("syncAccessLead")),
    pickerConfigured()
      ? h("button", { type: "button", onclick: async () => {
        try {
          if (await pickFilesIn(st.folderId, { title: t("syncGrantAccess") })) await runSync(() => engine.syncExperiment(st.uid));
          redraw();
        } catch (e) { showError(e); }
      } }, t("syncGrantAccess"))
      : h("p", { class: "muted small" }, t("shareNoPicker")));
}

function conflictsBox(st, redraw) {
  const fmt = (c) => t("syncConflictItem", {
    name: c.name,
    kept: c.kept === "local" ? t("syncKeptLocal") : c.device || t("syncAnotherDevice"),
    from: c.kept === "local" ? c.device || t("syncAnotherDevice") : t("syncKeptLocal"),
  });
  // Not an alert: edits made here always win; this only keeps the Drive versions they replaced, just in case.
  return h("details", { class: "sync-box sync-replaced" },
    h("summary", { class: "small" }, t("syncConflicts", { n: st.conflicts.length })),
    h("p", { class: "muted small" }, t("syncConflictsLead")),
    h("ul", null, st.conflicts.map((c, i) => h("li", null, h("span", null, fmt(c), " ", h("span", { class: "muted small" }, new Date(c.at).toLocaleString())), " ",
      h("button", { type: "button", class: "small", onclick: async () => { await engine.restoreConflict(st.uid, i); toast(t("syncRestored"), "ok"); redraw(); } }, t("syncRestore"))))),
    h("button", { type: "button", class: "small", onclick: async () => { await engine.dismissConflicts(st.uid); redraw(); } }, t("syncDismiss")));
}

async function shareBox(exp, st) {
  const link = shareLink(st.bundle?.fileId || st.folderId); // the single file: one selection for the recipient
  const email = h("input", { type: "email", placeholder: "name@example.org", autocomplete: "email" });
  const role = h("select", null, h("option", { value: "reader" }, t("shareReader")), h("option", { value: "writer" }, t("shareWriter")));
  const message = h("input", { placeholder: t("shareMessage") });
  const people = h("ul", { class: "share-people" });
  const box = h("div", { class: "sync-box" },
    h("h3", null, t("shareTitle")),
    h("p", { class: "muted small" }, t("shareLead")),
    h("form", { class: "share-form", onsubmit: async (e) => {
      e.preventDefault();
      const addr = email.value.trim();
      if (!emailOk(addr)) { toast(t("shareInvalidEmail"), "error"); return; }
      try {
        await engine.share(st.uid, addr, role.value, message.value.trim() || t("shareDefaultMessage", { link }));
        toast(t("shareDone", { email: addr }), "ok");
        email.value = ""; message.value = "";
        listPeople();
      } catch (err) { showError(err); }
    } },
    h("label", null, t("shareEmail"), email), h("label", null, t("shareRole"), role),
    h("button", { type: "submit", class: "primary" }, t("shareButton")), message),
    h("h3", null, t("sharePeople")), people,
    h("label", null, t("shareLink"), h("div", { class: "share-link" }, h("input", { value: link, readonly: true, onfocus: (e) => e.target.select() }),
      h("button", { type: "button", onclick: async () => { try { await navigator.clipboard.writeText(link); toast(t("shareCopied"), "ok"); } catch (e) { showError(e); } } }, t("shareCopy")))),
    pickerConfigured() ? null : h("p", { class: "muted small" }, t("shareNoPicker")));
  async function listPeople() {
    try {
      const list = (await engine.listShares(st.uid)).filter((p) => p.type !== "anyone");
      people.replaceChildren(...(list.length > 1 || list.some((p) => p.role !== "owner") ? list.map((p) => h("li", null,
        h("span", { class: "grow" }, p.emailAddress || p.displayName || p.type, " · ", p.role === "owner" ? t("shareOwner") : p.role === "writer" ? t("shareWriter") : t("shareReader")),
        p.role === "owner" ? null : h("button", { type: "button", class: "small ghost danger", onclick: async () => {
          if (!(await confirmDialog(t("shareRemoveConfirm", { email: p.emailAddress || p.displayName }), { ok: t("shareRemove"), danger: true }))) return;
          try { await engine.unshare(st.uid, p.id); listPeople(); } catch (e) { showError(e); }
        } }, t("shareRemove")))) : [h("li", { class: "muted small" }, t("shareNone"))]));
    } catch (e) { people.replaceChildren(h("li", { class: "error small" }, e.message || String(e))); }
  }
  if (drive.isConnected()) listPeople(); else people.replaceChildren(h("li", { class: "muted small" }, t("syncNotConnected")));
  return box;
}

// ------------------------------------------------------------------ experiments page: global panel
export function syncPanelButton(onChange = null) {
  if (!syncAvailable()) return null;
  return h("button", { type: "button", title: t("syncButtonHint"), onclick: () => syncPanel().then(() => onChange?.()) }, "☁ ", t("syncButton"));
}

export function syncPanel() {
  let off = null;
  return modal((close) => {
    const body = h("div", { class: "sync-dialog" });
    const draw = async () => {
      const g = await engine.getGlobal();
      const states = (await engine.states()).filter((s) => s.enabled);
      const all = h("input", { type: "checkbox", checked: g.syncAll, onchange: async () => { await engine.setSyncAll(all.checked); if (all.checked) runSync(); } });
      const err = lastSyncError();
      const names = new Map((await import("./db.js").then((db) => db.listExperiments())).map((e) => [e.id, e.name]));
      body.replaceChildren(...[
        h("h2", null, t("syncTitle")),
        drive.isConnected() ? null : h("p", { class: "warn small" }, t("syncNotConnected")),
        h("label", { class: "check" }, all, h("span", null, t("syncAllLabel"))),
        h("p", { class: "muted small" }, t("syncAllHint")),
        h("p", { class: "small" }, isSyncing() ? t("syncNowRunning") : when(g.lastSync), err ? h("span", { class: "error" }, h("br"), err.message || String(err)) : null),
        h("h3", null, t("syncExperiments")),
        states.length ? h("ul", { class: "sync-list" }, states.map((st) => h("li", null,
          h("span", { class: "grow" }, names.get(st.expId) || st.uid),
          st.role === "reader" ? h("span", { class: "tag" }, t("syncReadOnly")) : null,
          h("span", { class: ["sync-state", `sync-${statusOf(st)}`] }, ICON[statusOf(st)], " ", t(`syncShort_${statusOf(st)}`))))) : h("p", { class: "muted small" }, t("syncNoneYet")),
        h("div", { class: "actions dialog-actions" },
          pickerConfigured() ? h("button", { type: "button", title: t("syncOpenSharedHint"), onclick: () => { off?.(); close(null); openShared(); } }, t("syncOpenShared")) : null,
          h("button", { type: "button", disabled: isSyncing(), onclick: () => runSync() }, "⟳ ", t("syncNow")),
          h("button", { type: "button", class: "primary", onclick: () => { off?.(); close(null); } }, t("ok")))].filter(Boolean));
    };
    off = onSyncChange(() => { if (body.isConnected) draw(); });
    draw();
    return body;
  }).finally(() => off?.());
}

/** Picks a shared experiment folder (optionally the one of a share link), adds it and synchronises it.
 *  Resolves to the local experiment id, or null. */
/** Runs fn with a loading overlay that follows the sync progress of the experiment being opened. */
async function withLoading(name, fn) {
  const show = async () => {
    const st = (await engine.states()).find((s) => s.progress);
    const p = st?.progress;
    busy(p?.total ? t("openLoadingN", { name: p.name || name, i: p.done, n: p.total }) : t("openLoading", { name: p?.name || name }),
      p?.total ? p.done / p.total : null);
  };
  busy(t("openLoading", { name }));
  const off = onSyncChange(show);
  try { return await fn(); } finally { off(); idle(); }
}

export async function openShared(folderId = null) {
  try {
    if (!drive.isConnected()) await connectDrive();
    // One selection: the experiment's single file (<name>.motilityj) gives access to the whole experiment.
    const picked = await pickBundle({ fileId: folderId, title: t("openTitle") });
    if (!picked?.length) return null;
    const name = (picked[0].name || "").replace(/\.motilityj$/, "");
    let st = await withLoading(name, () => engine.addBundle(picked[0].id));
    await withLoading(name, () => engine.syncExperiment(st.uid));
    st = await engine.state(st.uid);
    if (!st?.expId) { toast(st?.error || t("openNotExperiment"), "error"); return null; }
    const db = await import("./db.js");
    const exp = await db.getExperiment(st.expId);
    toast(t("openAdded", { name: exp?.name || "" }), "ok");
    return st.expId;
  } catch (e) {
    showError(e);
    return null;
  }
}

// ------------------------------------------------------------------ shared with me: notices
const NOTIFIED_KEY = "motilityj.sync.notifiedInvites";
const notified = () => { try { return new Set(JSON.parse(localStorage.getItem(NOTIFIED_KEY) || "[]")); } catch { return new Set(); } };

/** Adds a shared experiment; when Google has not given access to its files yet, asks for them with the Picker.
 *  Resolves to the local experiment id, or null. */
export async function acceptInvite(invite) {
  try {
    let st = null;
    try { st = await withLoading(invite.name, () => engine.acceptInvite(invite.folderId)); }
    catch (e) { if (!pickerConfigured() || !["permission", "notFound", "notExperiment"].includes(e?.kind)) throw e; }
    // Google has not given access yet: one selection of the experiment's file in Google's window.
    if (!st?.expId && pickerConfigured()) return await openShared(invite.folderId);
    if (!st?.expId) { toast(t("inviteNeedsLink"), "error"); return null; }
    toast(t("openAdded", { name: invite.name }), "ok");
    return st.expId;
  } catch (e) { showError(e); return null; }
}

/** Card for the experiments page: "Ana shared «Swarming panel» with you · Add · Ignore". Updates itself. */
export function invitesCard(onAdded = null) {
  if (!syncAvailable()) return null;
  const card = h("section", { class: "card invites-card", hidden: true, "aria-live": "polite" });
  const draw = async () => {
    const list = await engine.invites();
    card.hidden = !list.length;
    if (!list.length) { card.replaceChildren(); return; }
    card.replaceChildren(
      h("h2", null, "📬 ", t("invitesTitle", { n: list.length })),
      h("ul", { class: "invite-list" }, list.map((inv) => h("li", null,
        h("span", { class: "grow" }, inv.from ? t("inviteFrom", { from: inv.from, name: inv.name }) : t("inviteNoFrom", { name: inv.name }),
          inv.at ? h("span", { class: "muted small" }, " · ", new Date(inv.at).toLocaleDateString()) : null),
        h("button", { class: "small primary", onclick: async () => { const id = await acceptInvite(inv); if (id) { onAdded?.(); location.hash = `#/e/${id}`; } } }, t("inviteAdd")),
        h("button", { class: "small ghost", onclick: async () => { await engine.dismissInvite(inv.folderId); } }, t("inviteIgnore"))))));
  };
  const off = onSyncChange(() => { if (!card.isConnected && card.dataset.drawn) { off(); return; } card.dataset.drawn = "1"; draw(); });
  draw();
  return card;
}

/** App start: announces once (toast, on any page) each experiment newly shared with this account. */
export function startInviteNotices() {
  if (!syncAvailable()) return;
  onSyncChange(async () => {
    const seen = notified();
    const fresh = (await engine.invites()).filter((i) => !seen.has(i.folderId));
    if (!fresh.length) return;
    for (const inv of fresh) {
      seen.add(inv.folderId);
      toast(h("span", null, inv.from ? t("inviteFrom", { from: inv.from, name: inv.name }) : t("inviteNoFrom", { name: inv.name }), " ",
        h("a", { href: "#/" }, t("inviteSee"))), "ok", 10_000);
    }
    try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify([...seen].slice(-200))); } catch { /* ignore */ }
  });
}

// ------------------------------------------------------------------ Share button (experiment page)
/** "Share" button for the experiment page header: connects Drive and synchronises the experiment if needed,
 *  then opens the sharing dialog (people, permission, link). Hidden when Drive is not configured. */
export function shareButton(exp) {
  if (!syncAvailable()) return null;
  return h("button", { type: "button", class: "share-button", title: t("shareButtonHint"), onclick: () => shareDialog(exp) },
    h("span", { "aria-hidden": "true" }, "👥 "), h("span", { class: "share-label" }, t("shareTitle")));
}

export async function shareDialog(exp) {
  try {
    if (!drive.isConnected()) await connectDrive();
    let st = await engine.stateOfExperiment(exp);
    if (st?.shared && st.role !== "owner") { toast(t("shareNeedsOwner"), "error"); return; }
    if (!st?.enabled || !st.folderId) { // it is shared through its folder in Drive: synchronise it first
      await withLoading(exp.name, () => enableSync(exp));
      st = await engine.stateOfExperiment(exp);
    }
    if (!st?.folderId) { toast(t("shareNeedsSync"), "error"); return; }
    if (!st.bundle?.fileId) { // the single file people open: written before the link is given out
      await withLoading(exp.name, () => engine.prepareShare(st.uid));
      st = await engine.stateOfExperiment(exp);
    }
    const box = await shareBox(exp, st);
    await modal((close) => h("div", { class: "sync-dialog share-dialog" },
      h("h2", null, "👥 ", t("shareTitle"), " · ", exp.name), box,
      h("div", { class: "actions dialog-actions" }, h("button", { type: "button", class: "primary", onclick: () => close(null) }, t("ok")))));
  } catch (e) { if (e?.message !== t("driveNoticeCancelled")) showError(e); }
}
