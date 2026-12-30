// UI of metadata from file names and of grouping: the "Names → metadata" dialog (template, preview, fields to fill,
// overwrite), the offer after an import, the Group by / sort controls and the group header summaries.
import { fmtNumber, h } from "./dom.js";
import { t } from "./i18n.js";
import { fieldDef } from "./metadata.js";
import { formatMeta } from "./metadata-ui.js";
import { GROUP_BY, GROUP_SORTS, NAME_FIELDS, applyTemplate, parseTemplate, planFromNames, proposeTemplate } from "./namegroups.js";
import { modal } from "./ui.js";

const fieldName = (key) => (key === "notes" ? t("colNotes") : t(`meta_${key}`));
const fmt = (key, v) => (key === "notes" ? String(v ?? "") : formatMeta(key, v));
const PREVIEW_MAX = 300;

const errorText = (tpl) => t(`ngErr_${tpl.error}`, { d: tpl.detail ?? "" });

/**
 * Dialog to fill metadata from the file names of `images`. Resolves to { template, plan } (plan of namegroups.planFromNames
 * with the ticked fields) or null.
 */
export function nameMetaDialog(images, exp) {
  const proposal = proposeTemplate(images.map((i) => i.name));
  const start = exp.nameTemplate || proposal?.template || "{strain} {bioRep} {agarPct}";
  const input = h("input", { class: "ng-template", value: start, spellcheck: false, autocomplete: "off", "aria-label": t("ngTemplate") });
  const status = h("p", { class: "small ng-status", "aria-live": "polite" });
  const fieldsBox = h("div", { class: "ng-fields" });
  const overwrite = h("input", { type: "checkbox" });
  const preview = h("div", { class: "ng-preview" }); // not .table-wrap, which phones hide
  const applyBtn = h("button", { type: "submit", class: "primary" }, t("ngApply", { n: 0 }));
  const ticked = new Map(); // field -> checked, kept while the template is edited
  let state = null;

  const placeholders = h("p", { class: "small muted ng-placeholders" }, t("ngPlaceholders"), ": ",
    NAME_FIELDS.map((k, i) => [i ? " " : "", h("button", { type: "button", class: "chip", title: fieldName(k),
      onclick: () => { insert(`{${k}}`); } }, `{${k}}`)]));
  function insert(text) {
    const a = input.selectionStart ?? input.value.length, b = input.selectionEnd ?? a;
    const before = input.value.slice(0, a), after = input.value.slice(b);
    input.value = `${before}${before && !/\s$/.test(before) ? " " : ""}${text}${after}`;
    input.focus();
    update();
  }

  function update() {
    const tpl = parseTemplate(input.value);
    if (tpl.error) {
      state = null;
      status.className = "small ng-status warn-text";
      status.textContent = errorText(tpl);
      fieldsBox.replaceChildren();
      preview.replaceChildren();
      applyBtn.disabled = true;
      applyBtn.textContent = t("ngApply", { n: 0 });
      return;
    }
    const boxes = tpl.fields.map((key) => {
      if (!ticked.has(key)) ticked.set(key, true);
      const box = h("input", { type: "checkbox", checked: ticked.get(key), onchange: () => { ticked.set(key, box.checked); update(); } });
      return h("label", { class: "check" }, box, fieldName(key));
    });
    fieldsBox.replaceChildren(h("span", { class: "small muted" }, t("ngApplyFields"), ":"), ...boxes);
    const keys = tpl.fields.filter((k) => ticked.get(k));
    const plan = planFromNames(images, tpl, keys, { overwrite: overwrite.checked });
    const matched = plan.filter((r) => r.values).length;
    status.className = ["small ng-status", matched ? "" : "warn-text"].join(" ");
    status.textContent = matched ? t("ngMatched", { m: matched, n: images.length }) : t("ngMatchedNone");
    const nChange = plan.filter((r) => r.changes.some((c) => ["set", "update", "overwrite"].includes(c.status))).length;
    applyBtn.disabled = !nChange;
    applyBtn.textContent = nChange ? t("ngApply", { n: nChange }) : t("ngNothing");
    state = { tpl, plan };

    // Unmatched names first: they are the ones to look at.
    const rows = plan.slice().sort((a, b) => (!!a.values - !!b.values));
    const cell = (r, key) => {
      if (!r.values) return h("td");
      const c = r.changes.find((x) => x.key === key);
      const v = r.values[key];
      if (v == null) return h("td");
      if (!c) return h("td", { class: "ng-off" }, fmt(key, v));
      if (c.status === "hand") return h("td", { class: "ng-hand", title: t("ngKept", { v: fmt(key, c.from) }) }, h("s", null, fmt(key, v)), " ", h("span", { class: "small" }, fmt(key, c.from)));
      if (c.status === "overwrite") return h("td", { class: "ng-over", title: t("ngWillOverwrite", { v: fmt(key, c.from) }) }, fmt(key, v), " ⚠");
      return h("td", { class: c.status === "same" ? "ng-same" : "ng-set" }, fmt(key, v));
    };
    preview.replaceChildren(
      h("table", { class: "results ng-table" },
        h("thead", null, h("tr", null, h("th", null, t("ngColFile")), tpl.fields.map((k) => h("th", { class: ticked.get(k) ? null : "ng-off" }, fieldName(k))))),
        h("tbody", null, rows.slice(0, PREVIEW_MAX).map((r) => h("tr", { class: r.values ? null : "ng-nomatch" },
          h("td", { class: "file-cell" }, r.img.name),
          r.values ? tpl.fields.map((k) => cell(r, k)) : h("td", { colspan: tpl.fields.length, class: "warn-text small" }, t("ngNoMatch")))))),
      rows.length > PREVIEW_MAX ? h("p", { class: "small muted" }, t("ngShowingFirst", { n: PREVIEW_MAX })) : null);
  }
  input.addEventListener("input", update);
  overwrite.addEventListener("change", update);
  update();

  return modal((close) => h("form", { class: "ng-dialog", onsubmit: (e) => {
    e.preventDefault();
    if (state) close({ template: input.value.trim(), plan: state.plan });
  } },
  h("h2", null, t("ngTitle")),
  h("p", { class: "muted small" }, t("ngLead")),
  h("label", { class: "ng-template-label" }, t("ngTemplate"), input),
  proposal && proposal.template !== start
    ? h("p", { class: "small" }, t("ngProposed", { tpl: proposal.template }), " ",
      h("button", { type: "button", class: "small", onclick: () => { input.value = proposal.template; update(); } }, t("ngUseProposed")))
    : null,
  placeholders,
  h("p", { class: "help" }, t("ngSyntax")),
  status, fieldsBox,
  h("label", { class: "check", title: t("ngOverwriteHint") }, overwrite, t("ngOverwrite")),
  preview,
  h("div", { class: "actions dialog-actions" },
    h("button", { type: "button", onclick: () => close(null) }, t("cancel")),
    applyBtn)));
}

/** Offer to fill metadata from names when the newly imported images share a structure; null otherwise. */
export function nameOffer(images, proposal, onReview, onDismiss) {
  const example = images.map((i) => ({ i, v: applyTemplate(parseTemplate(proposal.template), i.name) })).find((x) => x.v);
  const ex = example ? `${example.i.name} → ${Object.entries(example.v).map(([k, v]) => `${fieldName(k)} ${fmt(k, v)}`).join(", ")}` : "";
  return h("div", { class: "note ng-offer", role: "note" },
    h("b", null, t("ngOfferTitle")), " ",
    t("ngOffer", { n: images.length, tpl: proposal.template, example: ex }), " ",
    h("span", { class: "actions" },
      h("button", { class: "small primary", onclick: onReview }, t("ngOfferButton")),
      h("button", { class: "small ghost", onclick: onDismiss }, t("ngDismiss"))));
}

// ---------------------------------------------------------------- grouping
export function groupByLabel(by) {
  if (by === "none") return t("ngGroupNone");
  if (by === "namePrefix" || by === "nameTemplate") return t(`ngGroup_${by}`);
  const def = fieldDef(by);
  return def?.unit ? `${t(`meta_${by}`)} (${def.unit})` : t(`meta_${by}`);
}

/** Display text of a group key. */
export function groupLabel(by, key) {
  if (key == null) return t("ngNotSet");
  const def = fieldDef(by);
  if (def?.type === "select") return formatMeta(by, key);
  if (def?.type === "number") return `${formatMeta(by, Number(key))}${def.unit ? ` ${def.unit}` : ""}`;
  return key;
}

/** Group by and sort controls. onChange(grouping) with the new { by, sort, desc }. */
export function groupControls(grouping, { hasTemplate }, onChange) {
  const by = h("select", { class: "small-select", "aria-label": t("ngGroupBy"), onchange: () => onChange({ ...grouping, by: by.value }) },
    GROUP_BY.map((k) => h("option", { value: k, selected: grouping.by === k, disabled: k === "nameTemplate" && !hasTemplate,
      title: k === "nameTemplate" ? t("ngGroupTemplateHint") : null }, groupByLabel(k))));
  const off = grouping.by === "none";
  const sort = h("select", { class: "small-select", "aria-label": t("ngSort"), disabled: off, onchange: () => onChange({ ...grouping, sort: sort.value }) },
    GROUP_SORTS.map((k) => h("option", { value: k, selected: grouping.sort === k }, t(`ngSort_${k}`))));
  const dir = h("button", { type: "button", class: "small", disabled: off, title: t("ngSortDir"), "aria-label": t("ngSortDir"),
    "aria-pressed": String(grouping.desc), onclick: () => onChange({ ...grouping, desc: !grouping.desc }) }, grouping.desc ? "↓" : "↑");
  return h("span", { class: "group-controls" }, h("label", { class: "inline-label" }, t("ngGroupBy"), " ", by),
    off ? null : h("label", { class: "inline-label" }, h("span", { class: "sr-only" }, t("ngSort")), sort), off ? null : dir);
}

const pm = (s, d, unit) => (s.mean == null ? null : `${fmtNumber(s.mean, d)}${s.sd != null ? ` ± ${fmtNumber(s.sd, d)}` : ""} ${unit}`);

/** Summary parts of a group: n, complete / incomplete, pending, mean ± SD area and diameter, phenotype majority. */
export function summaryParts(s) {
  return [
    t("ngGroupN", { n: s.n }),
    s.nAnalysed ? t("ngGroupCounts", { c: s.nComplete, i: s.nIncomplete }) : null,
    s.nNone ? t("summaryNone", { n: s.nNone }) : null,
    s.nPending ? t("ngGroupPending", { n: s.nPending }) : null,
    pm(s.area, 1, "mm²") && t("ngGroupArea", { m: pm(s.area, 1, "mm²") }),
    pm(s.diameter, 2, "mm") && t("ngGroupDiam", { m: pm(s.diameter, 2, "mm") }),
    s.phenotype ? t("ngGroupPhenotype", { label: s.phenotype.label, agree: s.phenotype.agree, n: s.phenotype.n }) : null,
  ].filter(Boolean);
}

/** Collapse toggle of a group: toggles the "collapsed" class of every element with its data-gid in `root`. */
export function collapseButton(root, gid, collapsed) {
  const btn = h("button", { type: "button", class: "ghost small group-toggle", "aria-expanded": String(!collapsed.has(gid)), title: t("ngCollapse"),
    onclick: (e) => {
      e.preventDefault();
      const now = !collapsed.has(gid);
      if (now) collapsed.add(gid); else collapsed.delete(gid);
      root.querySelectorAll(`[data-gid="${CSS.escape(gid)}"]`).forEach((el) => {
        el.classList.toggle("collapsed", now);
        el.querySelectorAll(".group-toggle").forEach((b) => { b.setAttribute("aria-expanded", String(!now)); b.textContent = now ? "▸" : "▾"; });
      });
    } }, collapsed.has(gid) ? "▸" : "▾");
  return btn;
}

export const groupId = (key) => `g:${key == null ? "" : key.toLowerCase()}`;
