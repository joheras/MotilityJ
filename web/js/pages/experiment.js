// Experiment page: add images (dropzone, file picker, camera), assay conditions, thumbnails, results table
// (configurable columns, inline and bulk metadata editing), motility phenotype rules, analyse all, export.
import { analyseImages } from "../analyze.js";
import * as db from "../db.js";
import { fmtNumber, h } from "../dom.js";
import { driveEnabled, saveExperimentToDrive } from "../drive-ui.js";
import { rowContext, visibleColumns } from "../columns.js";
import { buildComparison } from "../compare.js";
import { comparisonCard } from "../compare-ui.js";
import { BACKUP_EXT, backupBlob, comparisonTable, csvBlob, download, excelBlob, safeFileName, tidyTable } from "../export.js";
import { figureDialog } from "../figure-ui.js";
import { t } from "../i18n.js";
import { ACCEPT, importFile, isImageFile } from "../images.js";
import { fieldDef, isEmpty, isExcluded } from "../metadata.js";
import { takeBulkEditShortcut } from "../bulk-edit-link.js";
import { assayCard, bulkEditDialog, columnsDialog, conflictWarning, formatMeta, metaInput } from "../metadata-ui.js";
import { applyPlan, experimentTemplate, groupImages, groupingOf, isStructured, proposeTemplate, undoPlan } from "../namegroups.js";
import { collapseButton, groupControls, groupId, groupLabel, nameMetaDialog, nameOffer, summaryParts } from "../namegroups-ui.js";
import { classifyImages } from "../phenotype.js";
import { phenotypeBadge, phenotypeCard, phenotypeWarning, ratioText } from "../phenotype-ui.js";
import { requestPersistence } from "../pwa.js";
import { checkPhoto } from "../quality.js";
import { qualityBadge, storedQuality } from "../quality-ui.js";
import { seriesCard } from "../series-ui.js";
import { readOnlyNote, shareButton, syncChip } from "../sync-ui.js";
import { needsReview, overlayThumb } from "../thumbs.js";
import { busy, confirmDialog, fileButton, idle, menu, showError, toast } from "../ui.js";
import { deleteExperimentAsk, renameExperiment } from "./experiments.js";

export const classBadge = (result) => result
  ? h("span", { class: ["badge", result.klass === "complete" ? "cat-s" : result.klass === "none" ? "cat-none" : "cat-i"],
    title: result.klass === "none" ? t("noneHint") : null },
  t(result.klass), result.edited ? h("span", { title: t("editedByHand") }, " ✎") : null)
  : h("span", { class: "badge cat-na" }, t("pending"));

const excludedBadge = (img) => (isExcluded(img)
  ? h("span", { class: "badge cat-x", title: t("excludedBadgeHint", { why: img.meta.excluded }) }, t("excludedBadge"))
  : null);

const reviewBadge = (result) => needsReview(result)
  ? h("span", { class: "badge cat-r", title: t("needsReviewHint") }, "⚠ ", t("needsReview")) : null;

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1)); };

export async function render(view, { expId }, ctx) {
  const exp = await db.getExperiment(expId);
  if (!exp) {
    view.replaceChildren(h("div", { class: "card empty" }, h("h2", null, t("notFound")), h("a", { href: "#/" }, t("backToExperiments"))));
    return;
  }
  let images = [];
  const urls = [];
  const selected = new Set();
  const collapsed = new Set(); // ids of collapsed groups (namegroups-ui.groupId)
  let offer = null; // { ids, proposal }: offer to fill metadata from the names of just-imported images

  async function addFiles(files) {
    const list = files.filter(isImageFile);
    const skipped = files.length - list.length;
    const errors = [];
    let warned = 0;
    const newIds = [];
    requestPersistence();
    try {
      for (let i = 0; i < list.length; i++) {
        busy(t("importingN", { i: i + 1, n: list.length }), i / list.length);
        try {
          const fields = await importFile(list[i]);
          // Photo quality check on the stored copy (non-blocking: the image is added anyway).
          const quality = storedQuality(await checkPhoto(fields.blob, { origWidth: fields.origWidth }).catch(() => null), fields.width);
          if (quality?.items.length) warned++;
          const id = db.newId();
          newIds.push(id);
          await db.putImage({ id, experimentId: exp.id, name: list[i].name || `photo-${Date.now()}.jpg`, added: Date.now() + i, notes: "", meta: {}, result: null, ...fields, quality });
        } catch (e) {
          errors.push(e.message === "unsupported" ? t("unsupportedFile", { name: list[i].name }) : `${list[i].name}: ${e.message}`);
        }
      }
    } finally { idle(); }
    await db.touchExperiment(exp.id);
    const added = list.length - errors.length;
    if (added) toast(t("imagesAdded", { n: added }), "ok");
    if (warned) toast(t("qualityImported", { n: warned }));
    if (skipped) toast(t("skippedFiles", { n: skipped }), "error");
    errors.forEach((e) => toast(e, "error"));
    // Names such as "G062 a 0.5", "G062 b 0.5"…: offer to fill strain, replicate and agar % from them.
    const proposal = newIds.length >= 2 ? proposeTemplate((await db.listImages(exp.id)).filter((i) => newIds.includes(i.id)).map((i) => i.name)) : null;
    offer = isStructured(proposal) ? { ids: newIds, proposal } : offer;
    await draw();
  }

  async function namesToMeta(list = images) {
    const res = await nameMetaDialog(list, exp);
    if (!res) return;
    const { changed, undo } = applyPlan(res.plan);
    try {
      for (const img of changed) await db.putImage(img);
      exp.nameTemplate = res.template;
      if (changed.length) exp.nameUndo = { n: changed.length, images: undo };
      exp.updated = Date.now();
      await db.putExperiment(exp);
      toast(t("ngApplied", { n: changed.length }), "ok");
    } catch (e) { showError(e); }
    offer = null;
    await draw();
  }

  async function undoNames() {
    if (!exp.nameUndo) return;
    const restored = undoPlan(images, exp.nameUndo.images);
    try {
      for (const img of restored) await db.putImage(img);
      delete exp.nameUndo;
      exp.updated = Date.now();
      await db.putExperiment(exp);
      toast(t("ngUndone", { n: restored.length }), "ok");
    } catch (e) { showError(e); }
    await draw();
  }

  async function setGrouping(grouping) {
    exp.grouping = grouping;
    try { await db.putExperiment(exp); } catch (e) { showError(e); }
    await draw();
  }

  async function analyseAll() {
    const pending = images.filter((i) => !i.result);
    let todo = pending;
    if (!pending.length) {
      if (!images.length) return;
      const ok = await confirmDialog(t("reanalyseAllConfirm", { n: images.length }), { ok: t("reanalyse") });
      if (!ok) return;
      todo = images;
    }
    const { n, errors, cancelled } = await analyseImages(todo);
    if (n) toast(t("analysedN", { n }), "ok");
    if (cancelled) toast(t("cancelled"));
    errors.forEach((e) => toast(e, "error"));
    await draw();
  }

  async function saveAssay(meta) {
    exp.meta = meta;
    exp.updated = Date.now();
    try { await db.putExperiment(exp); toast(t("assaySaved"), "ok"); } catch (e) { showError(e); }
    await draw({ assayOpen: true });
  }

  async function savePhenotypeRules(ids) {
    exp.phenotypeRules = ids;
    exp.updated = Date.now();
    try { await db.putExperiment(exp); toast(t("phSaved"), "ok"); } catch (e) { showError(e); }
    await draw({ phenotypeOpen: true });
  }

  async function bulkEdit() {
    const list = images.filter((i) => selected.has(i.id));
    if (!list.length) return;
    const changes = await bulkEditDialog(list, exp);
    if (!changes) return;
    for (const img of list) {
      img.meta = { ...img.meta, ...changes };
      await db.putImage(img);
    }
    await db.touchExperiment(exp.id);
    toast(t("bulkEdited", { n: list.length }), "ok");
    await draw();
  }

  async function chooseColumns() {
    const ids = await columnsDialog(ctx.settings);
    if (!ids) return;
    ctx.settings = { ...ctx.settings, resultColumns: ids === "reset" ? null : ids };
    try { await db.saveSettings(ctx.settings); } catch (e) { showError(e); }
    await draw();
  }

  const camera = () => fileButton(h("span", null, "📷 ", t("takePhoto")), { accept: "image/*", capture: "environment", className: "button primary camera-button", onFiles: addFiles });
  const chooser = (cls = "button") => fileButton(t("chooseFiles"), { accept: ACCEPT, multiple: true, className: cls, onFiles: addFiles });

  async function draw({ assayOpen = false, phenotypeOpen = false } = {}) {
    images = await db.listImages(exp.id);
    for (const id of [...selected]) if (!images.some((i) => i.id === id)) selected.delete(id);
    urls.splice(0).forEach(URL.revokeObjectURL);
    const settings = ctx.settings;
    const pending = images.filter((i) => !i.result).length;
    const done = images.length - pending;
    const nComplete = images.filter((i) => i.result?.klass === "complete").length;
    const nNone = images.filter((i) => i.result?.klass === "none").length;

    const cmp = buildComparison(images, exp, settings);
    const analyseLabel = pending ? t("analyseN", { n: pending }) : t("analyseAll");
    const none = !images.length;
    const exportMenu = menu(h("span", null, "⤓ ", t("export")), [
      { label: t("exportExcelItem"), disabled: none, onClick: () => download(excelBlob(images, exp, settings), `${safeFileName(exp.name)}.xlsx`) },
      { label: t("exportCsvItem"), disabled: none, onClick: () => download(csvBlob(tidyTable(images, exp, settings)), `${safeFileName(exp.name)}.csv`) },
      { label: t("exportComparisonItem"), disabled: !cmp.nControls, onClick: () => download(csvBlob(comparisonTable(images, exp, settings)), `${safeFileName(exp.name)}-comparison.csv`) },
      { label: t("figItem"), disabled: !done, onClick: () => figureDialog(exp, images, settings) },
      { label: t("backupItem"), onClick: backup },
      driveEnabled() ? { label: t("driveSave"), onClick: () => saveExperimentToDrive(exp) } : null,
    ], { title: t("exportHint") });
    const moreMenu = menu("⋯", [
      { label: t("rename"), onClick: async () => { if (await renameExperiment(exp)) await draw(); } },
      { label: t("deleteExperiment"), danger: true, onClick: async () => { if (await deleteExperimentAsk(exp, images.length)) location.hash = "#/"; } },
    ], { title: t("moreActions"), className: "menu-more" });
    const head = h("div", { class: "page-head" },
      h("div", null,
        h("h1", null, exp.name),
        h("p", { class: "muted" }, t("nImages", { n: images.length }), images.length ? ` · ${t("nAnalysed", { n: done, total: images.length })}` : "")),
      h("div", { class: "actions head-actions" },
        h("button", { class: pending ? "primary" : "", onclick: analyseAll, disabled: none }, "▶ ", analyseLabel),
        none ? null : h("a", { class: "button iso-link", href: `#/e/${exp.id}/isolates`, title: t("isoOpenHint"), "aria-label": t("isoOpen") }, "▦", h("span", { class: "iso-link-label" }, " ", t("isoOpen"))),
        shareButton(exp), syncChip(exp, { onChange: draw }), exportMenu, moreMenu));

    // Summary tiles: what the experiment found, and what still needs attention.
    const areas = images.filter((i) => i.result?.klass === "incomplete").map((i) => rowContext(i, exp, settings).m?.areaMm2).filter(Number.isFinite);
    const nReview = images.filter((i) => needsReview(i.result) && !isExcluded(i)).length;
    const nExcluded = images.filter(isExcluded).length;
    const tile = (value, label, cls = "") => h("div", { class: ["stat-tile", cls] }, h("b", null, value), h("span", null, label));
    const stats = images.length ? h("div", { class: "stat-tiles" },
      tile(nComplete, t("complete"), "s"),
      tile(done - nComplete - nNone, t("incomplete"), "i"),
      nNone ? tile(nNone, t("none"), "none") : null,
      areas.length ? tile(h("span", null, fmtNumber(mean(areas), 1), areas.length > 1 ? h("small", null, ` ± ${fmtNumber(sd(areas), 1)}`) : null),
        t("meanIncompleteArea")) : null,
      nReview ? tile(nReview, t("needsReview"), "r") : null,
      nExcluded ? tile(nExcluded, t("excludedBadge"), "na") : null,
      pending ? tile(pending, t("pending"), "na") : null) : null;

    const dropzone = h("label", { class: "dropzone small-dropzone" },
      h("input", { type: "file", accept: ACCEPT, multiple: true, onchange: (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) addFiles(f); } }),
      h("span", null, h("b", null, t("dropHere")), h("br"), h("span", { class: "small" }, t("dropFormats"))));
    for (const ev of ["dragenter", "dragover"]) dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add("dragging"); });
    for (const ev of ["dragleave", "drop"]) dropzone.addEventListener(ev, () => dropzone.classList.remove("dragging"));
    dropzone.addEventListener("drop", (e) => { e.preventDefault(); const f = [...(e.dataTransfer?.files || [])]; if (f.length) addFiles(f); });

    const addCard = h("section", { class: "card add-card" },
      h("h2", null, t("addImages")),
      dropzone,
      h("div", { class: "photo-buttons" }, camera(), chooser(),
        driveEnabled() ? h("a", { class: "button", href: `#/inbox/${exp.id}` }, "☁ ", t("driveInbox")) : null));

    const urlOf = new Map();
    const thumb = (img) => {
      const url = urlOf.get(img.id);
      return h("a", { class: ["plate-thumb", isExcluded(img) ? "excluded" : null], href: `#/e/${exp.id}/i/${img.id}`, title: img.name },
        overlayThumb(img, url),
        h("span", { class: "thumb-name" }, img.name),
        h("span", { class: "thumb-badges" }, excludedBadge(img), classBadge(img.result), reviewBadge(img.result), qualityBadge(img.quality)));
    };
    for (const img of images) {
      const url = URL.createObjectURL(img.thumb || img.blob);
      urls.push(url);
      urlOf.set(img.id, url);
    }

    const cols = visibleColumns(settings, exp);
    let phenotypes = classifyImages(images, exp, settings);
    const phCells = new Map(); // image id -> { badge, ratio } cells, refreshed in place after inline metadata edits
    const conflictOpts = {
      // Select the images of one value and open the bulk editor, to fix the metadata of those images.
      onSelect: async (ids) => { selected.clear(); ids.forEach((id) => selected.add(id)); await bulkEdit(); await draw(); },
      // The differences are intended (e.g. two agar concentrations compared on purpose): hide until they change.
      onDismiss: async (signature) => { exp.conflictsAck = signature; try { await db.putExperiment(exp); } catch (e) { showError(e); } refreshWarning(); },
    };
    const warnings = () => [conflictWarning(images, exp, settings, conflictOpts), phenotypeWarning(images, exp, settings, phenotypes)].filter(Boolean);
    const warningSlot = h("div", { class: "warning-slot" }, warnings());
    const phSlot = h("div");
    const drawPhenotypeCard = (open = phSlot.querySelector("details")?.open ?? phenotypeOpen) =>
      phSlot.replaceChildren(phenotypeCard(exp, images, settings, phenotypes, savePhenotypeRules, { open }));
    // The comparison card and phenotypes follow metadata edits in the table without a full redraw.
    const compareSlot = h("div", { class: "compare-slot" }, images.length ? comparisonCard(exp, images, settings) : null);
    const refreshWarning = () => {
      phenotypes = classifyImages(images, exp, settings);
      for (const [id, td] of phCells) {
        const p = phenotypes.get(id);
        td.badge?.replaceChildren(phenotypeBadge(p, settings) || "");
        td.ratio?.replaceChildren(ratioText(p));
      }
      drawPhenotypeCard();
      warningSlot.replaceChildren(...warnings());
      const open = compareSlot.querySelector("details")?.open;
      const card = comparisonCard(exp, images, settings);
      if (open) card.open = true;
      compareSlot.replaceChildren(card);
    };
    drawPhenotypeCard();
    const selectAll = h("input", { type: "checkbox", "aria-label": t("selectAll"), checked: images.length > 0 && selected.size === images.length,
      onchange: () => { images.forEach((i) => (selectAll.checked ? selected.add(i.id) : selected.delete(i.id))); draw(); } });
    selectAll.indeterminate = selected.size > 0 && selected.size < images.length;

    const cell = (img, c, col) => {
      if (col.kind === "phenotype" || col.kind === "phenotypeRatio") {
        const ratio = col.kind === "phenotypeRatio";
        const td = h("td", { class: ratio ? "num" : "ph-cell" }, ratio ? ratioText(c.ph) : phenotypeBadge(c.ph, settings));
        phCells.set(img.id, { ...phCells.get(img.id), [ratio ? "ratio" : "badge"]: td });
        return td;
      }
      if (col.kind === "notes") {
        const notes = h("input", { class: "notes-input", value: img.notes || "", placeholder: t("addNote"), "aria-label": t("colNotes"),
          onchange: async () => { img.notes = notes.value; await db.putImage(img); } });
        return h("td", { class: "notes-cell" }, notes);
      }
      if (col.kind === "meta") {
        const def = fieldDef(col.key);
        const own = img.meta?.[col.key];
        const inherited = isEmpty(own) ? formatMeta(col.key, c.eff[col.key]) : formatMeta(col.key, exp.meta?.[col.key]);
        const input = metaInput(def, own, { className: "notes-input meta-input", placeholder: inherited,
          onChange: async (v) => { img.meta = { ...img.meta, [col.key]: v }; await db.putImage(img); refreshWarning(); } });
        input.setAttribute("aria-label", `${col.label()} · ${img.name}`);
        return h("td", { class: "meta-cell" }, input);
      }
      const v = col.value(c);
      return h("td", { class: "num" }, v == null ? (img.result ? "—" : "") : fmtNumber(v, col.digits));
    };

    // Groups (Group by): the table, the phone list and the gallery are split the same way.
    const grouping = groupingOf(exp);
    const grouped = grouping.by !== "none";
    const groups = groupImages(images.map((img) => rowContext(img, exp, settings, { cmp, phenotypes })), grouping, experimentTemplate(exp));
    const gAttrs = (g, cls) => ({ class: [cls, grouped && collapsed.has(groupId(g.key)) ? "collapsed" : null], dataset: grouped ? { gid: groupId(g.key) } : null });
    const groupTitle = (g) => [collapseButton(view, groupId(g.key), collapsed), " ", h("b", { class: "group-name" }, groupLabel(grouping.by, g.key)), " ",
      h("span", { class: "muted small group-summary" }, summaryParts(g.summary).join(" · "))];

    const row = (img, c) => {
      const box = h("input", { type: "checkbox", checked: selected.has(img.id), "aria-label": t("selectImage", { name: img.name }),
        onchange: () => { box.checked ? selected.add(img.id) : selected.delete(img.id); draw(); } });
      return h("tr", { class: [selected.has(img.id) ? "selected" : null, isExcluded(img) ? "excluded" : null] },
        h("td", { class: "sel-cell" }, box),
        h("td", { class: "file-cell" }, h("a", { href: `#/e/${exp.id}/i/${img.id}` }, img.name)),
        h("td", null, h("span", { class: "thumb-badges" }, excludedBadge(img), classBadge(img.result), reviewBadge(img.result), qualityBadge(img.quality))),
        cols.map((col) => cell(img, c, col)),
        h("td", { class: "row-actions" }, h("button", { class: "small ghost danger", title: t("removeImage"), "aria-label": t("removeImage"),
          onclick: async () => {
            if (await confirmDialog(t("removeImageConfirm", { name: img.name }), { ok: t("remove"), danger: true })) { await db.deleteImage(img.id); await draw(); }
          } }, "✕")));
    };
    const groupRow = (g) => {
      const ids = g.items.map((c) => c.img.id);
      const box = h("input", { type: "checkbox", "aria-label": t("ngSelectGroup", { g: groupLabel(grouping.by, g.key) }), checked: ids.every((id) => selected.has(id)),
        onchange: () => { ids.forEach((id) => (box.checked ? selected.add(id) : selected.delete(id))); draw(); } });
      box.indeterminate = !box.checked && ids.some((id) => selected.has(id));
      return h("tr", { class: "group-row" }, h("td", { class: "sel-cell" }, box), h("td", { colspan: cols.length + 3 }, groupTitle(g)));
    };
    const tbodies = groups.map((g) => h("tbody", gAttrs(g, "group-body"), grouped ? groupRow(g) : null, g.items.map((c) => row(c.img, c))));

    // Phones: a compact list (thumbnail with outline, class, area) instead of the wide table.
    const phoneItem = ({ img, m }) => h("li", { class: isExcluded(img) ? "excluded" : null }, h("a", { href: `#/e/${exp.id}/i/${img.id}` },
        overlayThumb(img, urlOf.get(img.id), { className: "thumb-frame small" }),
        h("span", { class: "rl-main" }, h("span", { class: "rl-name" }, img.name),
          h("span", { class: "thumb-badges" }, excludedBadge(img), classBadge(img.result), reviewBadge(img.result), qualityBadge(img.quality), phenotypeBadge(phenotypes.get(img.id), settings))),
        h("span", { class: "rl-area num" }, m?.areaMm2 != null ? h("span", null, fmtNumber(m.areaMm2, 1), h("small", null, " mm²")) : "")));
    const phoneList = h("ul", { class: "result-list" }, grouped
      ? groups.map((g) => h("li", gAttrs(g, "rl-group"), h("div", { class: "rl-group-head" }, groupTitle(g)), h("ul", { class: "rl-items" }, g.items.map(phoneItem))))
      : groups[0].items.map(phoneItem));

    const tableTools = h("div", { class: "table-tools" },
      h("button", { class: "small", onclick: bulkEdit, disabled: !selected.size, title: t("bulkEditHint") }, "✎ ", selected.size ? t("bulkEditN", { n: selected.size }) : t("bulkEdit")),
      h("button", { class: "small", onclick: chooseColumns }, "▦ ", t("columns")),
      h("button", { class: "small", onclick: () => namesToMeta(), title: t("ngButtonHint") }, "🏷 ", t("ngButton")),
      exp.nameUndo ? h("button", { class: "small", onclick: undoNames, title: t("ngUndoHint", { n: exp.nameUndo.n }) }, "↶ ", t("ngUndo")) : null,
      groupControls(grouping, { hasTemplate: !!experimentTemplate(exp) }, setGrouping),
      grouped ? h("span", { class: "muted small" }, t("ngNGroups", { n: groups.length })) : null);
    const freshImages = offer ? images.filter((i) => offer.ids.includes(i.id)) : [];
    const offerEl = freshImages.length >= 2
      ? nameOffer(freshImages, offer.proposal, () => namesToMeta(freshImages), () => { offer = null; offerEl.remove(); })
      : null;

    const diam = exp.meta?.plateDiameterMm > 0 ? exp.meta.plateDiameterMm : settings.plateDiameterMm;
    const results = h("section", { class: "card" },
      h("div", { class: "section-head" },
        h("h2", null, t("results")),
        images.length ? h("span", { class: "muted small" }, t("summary", { c: nComplete, i: done - nComplete - nNone, p: pending }),
          nNone ? ` · ${t("summaryNone", { n: nNone })}` : "") : null),
      warningSlot,
      offerEl,
      images.length ? tableTools : null,
      images.length
        ? h("div", { class: "table-wrap" }, h("table", { class: "results" },
          h("thead", null, h("tr", null, h("th", { class: "sel-cell" }, selectAll), h("th", null, t("colFile")), h("th", null, t("colClass")),
            cols.map((col) => h("th", { class: col.num ? "num" : null, title: col.label() }, col.header())), h("th"))),
          tbodies))
        : h("p", { class: "muted" }, t("noImagesYet")),
      images.length ? phoneList : null,
      images.length ? h("p", { class: "muted small" }, t("areaNote", { d: diam }),
        settings.manualPxPerMm > 0 ? ` ${t("manualScaleActive", { s: settings.manualPxPerMm })}` : "", " ", h("a", { href: "#/settings" }, t("settings"))) : null);

    const series = await seriesCard(exp, images, settings, draw, urls);
    const gallery = images.length ? h("section", { class: "card" }, h("h2", null, t("images")), grouped
      ? groups.map((g) => h("div", gAttrs(g, "gallery-group"), h("h3", { class: "group-head" }, groupTitle(g)), h("div", { class: "plates" }, g.items.map((c) => thumb(c.img)))))
      : h("div", { class: "plates" }, images.map(thumb))) : null;

    // Phones: main actions in a bar at the bottom of the screen.
    const bottom = h("div", { class: "nav bottom-bar" }, camera(), chooser("button bottom-choose"),
      h("button", { class: pending ? "primary" : "", onclick: analyseAll, disabled: !images.length }, "▶ ", analyseLabel));

    view.replaceChildren(...[
      h("div", { class: "crumbs" }, h("a", { href: "#/" }, t("experiments")), " › ", exp.name),
      readOnlyNote(exp),
      head, stats, assayCard(exp, settings, saveAssay, { open: assayOpen }), phSlot, addCard, results, compareSlot, series, gallery, bottom].filter(Boolean));
  }

  async function backup() {
    try {
      busy(t("preparingBackup"));
      download(await backupBlob([exp]), `${safeFileName(exp.name)}${BACKUP_EXT}`);
    } catch (e) { showError(e); } finally { idle(); }
  }

  view.classList.add("with-bottom-bar");
  await draw();
  const shortcut = takeBulkEditShortcut(exp.id); // from the isolate profiles: images without strain / assay type
  if (shortcut) {
    shortcut.forEach((id) => images.some((i) => i.id === id) && selected.add(id));
    await draw();
    if (selected.size) bulkEdit();
  }
  return () => urls.forEach(URL.revokeObjectURL);
}
