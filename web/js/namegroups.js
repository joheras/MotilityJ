// Sample names -> metadata, and grouping of an experiment's images (pure, no DOM).
//
// File names of plate photos usually encode the sample: "G062 a 0.5.jpg", "G103a-0.3.jpg", "PA14-B-0.3 (2).jpg"
// = strain, replicate letter and agar %. tokenize() splits a name on spaces, "-", "_", "." and on a digit→letter
// boundary ("G103a" -> "G103", "a"; identifiers such as "PA14" or "PAO1" stay whole), reads "0.3" / "0,3" as numbers,
// "24h" / "30min" as times in hours and "(2)" as a copy suffix.
//
// A name template maps tokens to metadata fields: "{strain} {bioRep} {agarPct}". Separators in a template do not
// matter (any separator matches), literal text must match (case-insensitive), [text] is optional literal text,
// {_} skips one token and * any number of tokens. Copy suffixes are ignored unless a template needs them. Power users can write a regular expression
// with named groups instead: "re:^(?<strain>G\d+)(?<bioRep>[a-c])". proposeTemplate() guesses a template from the
// names of an experiment.
//
// Grouping: groupImages() splits row contexts (columns.rowContext) by a metadata field, the name prefix or the
// name-template sample (the template fields except replicates) and summarises each group.
import { aggregatePhenotype } from "./isolates.js";
import { ASSAY_TYPES, EXPERIMENT_FIELDS, IMAGE_FIELDS, fieldDef, isEmpty, isExcluded } from "./metadata.js";

// ------------------------------------------------------------------ tokens
const EXT_RE = /\.[a-z][a-z0-9]{1,4}$/i;
export const stripExt = (name) => String(name ?? "").trim().replace(EXT_RE, "");

const TIME_UNITS = { min: 1 / 60, mins: 1 / 60, minute: 1 / 60, minutes: 1 / 60, h: 1, hr: 1, hrs: 1, hour: 1, hours: 1, day: 24, days: 24 };
// copy "(2)" | time "24h", "t05h", "2,5h", "30min" | identifier "G103", "PA14" | word "a", "LB" | number "0.3", "0,3", "12"
const TOKEN_RE = /\(\s*(\d+)\s*\)|(?<![\p{L}\d])t?(\d+(?:[.,]\d+)?)(minutes|minute|mins|min|hours|hour|hrs|hr|h|days|day)(?![a-z0-9])|([\p{L}]+\d+)(?![.,]?\d)|([\p{L}]+)|(\d+(?:[.,]\d+)?)/giu;

const toNumber = (s) => Number(String(s).replace(",", "."));

/** Tokens of a name (extension removed): [{ text, kind: "copy"|"time"|"id"|"word"|"num", value? }]. */
export function tokenize(name, { keepExt = false } = {}) {
  const s = keepExt ? String(name ?? "") : stripExt(name);
  const out = [];
  for (const m of s.matchAll(TOKEN_RE)) {
    if (m[1] != null) out.push({ text: m[0], kind: "copy", value: Number(m[1]) });
    else if (m[2] != null) out.push({ text: m[0], kind: "time", value: toNumber(m[2]) * TIME_UNITS[m[3].toLowerCase()] });
    else if (m[4] != null) out.push({ text: m[4], kind: "id" });
    else if (m[5] != null) out.push({ text: m[5], kind: "word" });
    else out.push({ text: m[6], kind: "num", value: toNumber(m[6]) });
  }
  return out;
}

/** The leading sample identifier of a name: the first letters+digits token ("in_G105a-0.3" -> "G105"), else the first token. */
export function namePrefix(name) {
  const toks = tokenize(name).filter((t) => t.kind !== "copy");
  return (toks.find((t) => t.kind === "id") || toks[0])?.text ?? null;
}

// --------------------------------------------------------------- templates
/** Metadata fields a template can fill, in the order of the dialog. "notes" fills the image notes. */
export const NAME_FIELDS = ["strain", "condition", "bioRep", "techRep", "incubationTimeH", "agarPct", "assayType", "medium", "incubationTempC", "notes"];
const REPLICATE_FIELDS = new Set(["bioRep", "techRep", "notes"]);
const typeOf = (key) => (key === "notes" ? "text" : fieldDef(key)?.type ?? "text");

const ASSAY_WORDS = { swim: "swim", swimming: "swim", swarm: "swarm", swarming: "swarm", twitch: "twitch", twitching: "twitch" };

/** Value of a token for a field, or undefined when the token does not fit (a number field needs a number). */
function tokenValue(key, tok) {
  const type = typeOf(key);
  if (type === "number") {
    if (tok.kind === "num" || tok.kind === "time") return tok.value;
    return undefined;
  }
  if (type === "select") {
    const v = ASSAY_WORDS[tok.text.toLowerCase()] ?? tok.text.toLowerCase();
    return ASSAY_TYPES.includes(v) ? v : undefined;
  }
  if (tok.kind === "copy") return String(tok.value);
  return tok.kind === "num" ? tok.text.replace(",", ".") : tok.text;
}

/** Value of a regex group for a field (numbers parsed, assay words mapped); undefined when it does not fit. */
function textValue(key, s) {
  const str = String(s ?? "").trim();
  if (str === "") return undefined;
  const type = typeOf(key);
  if (type === "number") {
    const n = toNumber(str.replace(/[^\d.,+-]/g, ""));
    return Number.isFinite(n) && /\d/.test(str) ? n : undefined;
  }
  if (type === "select") return tokenValue(key, { text: str, kind: "word" });
  return str.slice(0, 200);
}

/**
 * Parses a template string -> { kind: "tokens", slots, fields } | { kind: "regex", re, fields } | { error, detail }.
 * slots: [{ type: "field", key } | { type: "skip" } | { type: "star" } | { type: "lit", text } | { type: "opt", texts }]
 */
export function parseTemplate(str) {
  const src = String(str ?? "").trim();
  if (!src) return { error: "empty" };
  const reSrc = src.startsWith("re:") ? src.slice(3).trim() : /^\/.+\/[a-z]*$/i.test(src) ? src.slice(1, src.lastIndexOf("/")) : null;
  if (reSrc != null) {
    let re;
    try { re = new RegExp(reSrc, "iu"); } catch (e) { return { error: "regex", detail: e.message }; }
    const names = [...reSrc.matchAll(/\(\?<([A-Za-z_]\w*)>/g)].map((m) => m[1]);
    const bad = names.find((n) => !NAME_FIELDS.includes(n));
    if (bad) return { error: "field", detail: bad };
    if (!names.length) return { error: "noFields" };
    return { kind: "regex", re, fields: names };
  }
  const slots = [];
  const fields = [];
  for (const m of src.matchAll(/\{\s*([^}]*?)\s*\}|(\*)|\[([^\]]*)\]|([^{}*[\]]+)/g)) {
    if (m[3] != null) {
      const texts = tokenize(m[3], { keepExt: true }).map((t) => t.text);
      if (texts.length) slots.push({ type: "opt", texts });
    } else if (m[2]) { if (slots.at(-1)?.type !== "star") slots.push({ type: "star" }); }
    else if (m[4] != null) for (const tok of tokenize(m[4], { keepExt: true })) slots.push({ type: "lit", text: tok.text });
    else if (m[1] === "_" || m[1] === "") slots.push({ type: "skip" });
    else if (NAME_FIELDS.includes(m[1])) {
      if (fields.includes(m[1])) return { error: "duplicate", detail: m[1] };
      fields.push(m[1]);
      slots.push({ type: "field", key: m[1] });
    } else return { error: "field", detail: m[1] };
  }
  if (/[{}[\]]/.test(src.replace(/\{[^{}]*\}|\[[^[\]]*\]/g, ""))) return { error: "brace" };
  if (!fields.length) return { error: "noFields" };
  return { kind: "tokens", slots, fields };
}

// Backtracking match of tokens against slots; returns { key: value } or null.
function matchSlots(slots, toks) {
  const out = {};
  const go = (si, ti) => {
    if (si === slots.length) return ti === toks.length;
    const slot = slots[si];
    if (slot.type === "star") {
      for (let k = ti; k <= toks.length; k++) if (go(si + 1, k)) return true;
      return false;
    }
    if (slot.type === "opt") {
      const n = slot.texts.length;
      if (toks.slice(ti, ti + n).map((t) => t.text.toLowerCase()).join(" ") === slot.texts.join(" ").toLowerCase() && go(si + 1, ti + n)) return true;
      return go(si + 1, ti);
    }
    if (ti >= toks.length) return false;
    const tok = toks[ti];
    if (slot.type === "lit") return tok.text.toLowerCase() === slot.text.toLowerCase() && go(si + 1, ti + 1);
    if (slot.type === "skip") return go(si + 1, ti + 1);
    const v = tokenValue(slot.key, tok);
    if (v === undefined) return false;
    out[slot.key] = v;
    return go(si + 1, ti + 1);
  };
  return go(0, 0) ? { ...out } : null;
}

/** Parsed name template of an experiment (exp.nameTemplate, last used in "Names → metadata"), or null. */
export function experimentTemplate(exp) {
  if (!exp?.nameTemplate) return null;
  const tpl = parseTemplate(exp.nameTemplate);
  return tpl.error ? null : tpl;
}

/** Values of the template fields in a file name: { field: value } (numbers for number fields), or null if it does not match. */
export function applyTemplate(tpl, name) {
  if (!tpl || tpl.error) return null;
  if (tpl.kind === "regex") {
    const m = stripExt(name).match(tpl.re);
    if (!m?.groups) return null;
    const out = {};
    for (const key of tpl.fields) {
      const v = textValue(key, m.groups[key]);
      if (v === undefined) { if (m.groups[key] != null && m.groups[key] !== "") return null; continue; }
      out[key] = v;
    }
    return out;
  }
  const all = tokenize(name);
  const plain = all.filter((t) => t.kind !== "copy");
  return matchSlots(tpl.slots, plain) ?? (plain.length !== all.length ? matchSlots(tpl.slots, all) : null);
}

const REP_LETTERS = /^(r|rep|br|bio|biorep|replicate)$/i;
const TECH_LETTERS = /^(tr|tech|techrep)$/i;

/**
 * Guesses a template from file names: the most common token structure, with the tokens that are the same in every
 * name kept as literal text and the varying ones mapped to fields by their kind (identifier -> strain, single letter
 * -> biological replicate, decimal number -> agar %, time -> incubation time, assay word -> assay type, ...).
 * -> { template, matched, total, fields } or null when no name has a usable token.
 */
export function proposeTemplate(names) {
  const list = names.map((n) => tokenize(n).filter((t) => t.kind !== "copy"));
  const total = names.length;
  if (!total) return null;
  const sigOf = (toks) => toks.map((t) => (t.kind === "num" && !/[.,]/.test(t.text) ? "int" : t.kind)).join(" ");
  const counts = new Map();
  for (const toks of list) if (toks.length) counts.set(sigOf(toks), (counts.get(sigOf(toks)) || 0) + 1);
  if (!counts.size) return null;
  const [sig] = [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length)[0];
  const kinds = sig.split(" ");
  // Names with extra leading or trailing tokens ("in_G105a-0.3", "G107a-0.5_with_sat") match with a "*".
  const tailOf = (toks) => toks.slice(-kinds.length), headOf = (toks) => toks.slice(0, kinds.length);
  const tail = (toks) => sigOf(tailOf(toks)) === sig;
  const head = (toks) => sigOf(headOf(toks)) === sig;
  const exact = list.filter((t) => sigOf(t) === sig);
  const nLead = list.filter((t) => t.length > kinds.length && tail(t)).length;
  const nTrail = list.filter((t) => t.length > kinds.length && head(t)).length;
  const lead = nLead > 0 && nLead >= total * 0.05;
  const trail = nTrail > 0 && nTrail >= total * 0.05;
  const aligned = list.filter((t) => t.length === kinds.length ? sigOf(t) === sig : (lead && tail(t)) || (trail && head(t)))
    .map((t) => (sigOf(t.slice(0, kinds.length)) === sig ? t.slice(0, kinds.length) : t.slice(-kinds.length)));
  const sample = aligned.length ? aligned : exact;

  const used = new Set();
  const take = (key) => (used.has(key) ? null : (used.add(key), key));
  const slots = kinds.map((kind, i) => {
    const toks = sample.map((t) => t[i]);
    const texts = new Set(toks.map((t) => t.text.toLowerCase()));
    const constant = sample.length > 1 && texts.size === 1;
    if (kind === "time") return { key: take("incubationTimeH") };
    const letters = (t) => t.text.replace(/\d+$/, "");
    if ([...texts].every((s) => ASSAY_WORDS[s])) return { key: take("assayType") };
    // A token that is the same in every name is literal text, except the strain and the agar %, which are worth
    // filling in even when an experiment has a single strain or agar concentration.
    if (constant && !(kind === "id" && !used.has("strain") && !REP_LETTERS.test(letters(toks[0]))) && kind !== "num") {
      return { type: "lit", text: toks[0].text };
    }
    if (kind === "id") {
      if (toks.every((t) => REP_LETTERS.test(letters(t)))) return { key: take("bioRep") };
      if (toks.every((t) => TECH_LETTERS.test(letters(t)))) return { key: take("techRep") };
      return { key: take("strain") || take("condition") };
    }
    if (kind === "word") {
      if (toks.filter((t) => t.text.length <= 2).length >= toks.length * 0.9) return { key: take("bioRep") || take("techRep") };
      return { key: (!kinds.slice(0, i).includes("id") && take("strain")) || take("condition") };
    }
    const values = toks.map((t) => t.value);
    if (kind === "num" && values.every((v) => v > 0 && v <= 5)) return { key: take("agarPct") || take("condition") };
    if (kind === "int" && values.every((v) => v >= 0 && v <= 20)) return { key: take(used.has("bioRep") ? "techRep" : "bioRep") || take("condition") };
    return { key: take("condition") };
  });
  const parts = slots.map((s) => (s.type === "lit" ? s.text : `{${s.key || "_"}}`));
  // Extra tokens that are always the same ("in_" before some names) are optional literal text, otherwise "*".
  const extra = (pick) => {
    const set = new Set(list.filter((t) => t.length > kinds.length && sigOf(pick(t)) === sig)
      .map((t) => (pick === tailOf ? t.slice(0, -kinds.length) : t.slice(kinds.length)).map((x) => x.text.toLowerCase()).join(" ")));
    return set.size === 1 ? `[${[...set][0]}]` : "*";
  };
  const template = [lead ? extra(tailOf) : null, ...parts, trail ? extra(headOf) : null].filter(Boolean).join(" ");
  const tpl = parseTemplate(template);
  if (tpl.error) return null;
  const matched = names.filter((n) => applyTemplate(tpl, n)).length;
  return { template, matched, total, fields: tpl.fields };
}

/** True when the names share a structure worth offering: ≥ 2 names, ≥ 80 % match and ≥ 2 fields. */
export const isStructured = (p) => !!p && p.total >= 2 && p.matched >= Math.max(2, p.total * 0.8) && p.fields.length >= 2;

// ----------------------------------------------------- applying to metadata
const currentValue = (img, key) => (key === "notes" ? (img.notes || null) : img.meta?.[key] ?? null);
const same = (a, b) => (isEmpty(a) && isEmpty(b)) || String(a) === String(b);

/**
 * What applying the template would change: [{ img, values, changes: [{ key, from, to, status }] }]
 * status: "set" (empty before), "same", "update" (was filled from a name before), "hand" (typed by hand: kept unless
 * overwrite), "overwrite" (typed by hand, overwritten). img.nameMeta keeps the values last filled from the name, so a
 * value that differs from it was typed (or bulk-edited) by hand.
 */
export function planFromNames(images, tpl, keys, { overwrite = false } = {}) {
  return images.map((img) => {
    const values = applyTemplate(tpl, img.name);
    const changes = !values ? [] : keys.filter((k) => k in values).map((key) => {
      const from = currentValue(img, key), to = values[key];
      let status;
      if (same(from, to)) status = "same";
      else if (isEmpty(from)) status = "set";
      else if (same(from, img.nameMeta?.[key])) status = "update";
      else status = overwrite ? "overwrite" : "hand";
      return { key, from, to, status };
    });
    return { img, values, changes };
  });
}

/** Applies a plan to the image objects (mutates them). -> { changed: [img], undo: { id: { meta, notes, nameMeta } } } */
export function applyPlan(plan) {
  const changed = [];
  const undo = {};
  for (const { img, changes } of plan) {
    const todo = changes.filter((c) => c.status === "set" || c.status === "update" || c.status === "overwrite");
    const record = changes.filter((c) => c.status !== "hand");
    if (!todo.length && !record.some((c) => !same(img.nameMeta?.[c.key], c.to))) continue;
    undo[img.id] = { meta: { ...(img.meta || {}) }, notes: img.notes ?? "", nameMeta: img.nameMeta ? { ...img.nameMeta } : null };
    const meta = { ...(img.meta || {}) };
    const nameMeta = { ...(img.nameMeta || {}) };
    for (const c of todo) {
      if (c.key === "notes") img.notes = c.to; else meta[c.key] = c.to;
    }
    for (const c of record) nameMeta[c.key] = c.to;
    img.meta = meta;
    img.nameMeta = nameMeta;
    changed.push(img);
  }
  return { changed, undo };
}

/**
 * Undoes applyPlan on the images of an undo record (mutates them); returns the images that were restored. Only values
 * still as filled from the name go back: a value edited by hand since then is kept.
 */
export function undoPlan(images, undo) {
  const out = [];
  for (const img of images) {
    const u = undo?.[img.id];
    if (!u) continue;
    const meta = { ...(img.meta || {}) };
    for (const key of new Set([...Object.keys(meta), ...Object.keys(u.meta || {})])) {
      if (!same(meta[key], u.meta?.[key]) && same(meta[key], img.nameMeta?.[key])) meta[key] = u.meta?.[key] ?? null;
    }
    if (!same(img.notes, u.notes) && same(img.notes, img.nameMeta?.notes)) img.notes = u.notes;
    img.meta = meta;
    if (u.nameMeta) img.nameMeta = { ...u.nameMeta }; else delete img.nameMeta;
    out.push(img);
  }
  return out;
}

// ---------------------------------------------------------------- grouping
const GROUP_FIELDS = [...IMAGE_FIELDS.map((f) => f.key).filter((k) => k !== "excluded"),
  ...EXPERIMENT_FIELDS.map((f) => f.key).filter((k) => !IMAGE_FIELDS.some((f) => f.key === k))];
/** Group-by options: none, metadata fields, the name prefix and the name-template sample. */
export const GROUP_BY = ["none", ...GROUP_FIELDS, "namePrefix", "nameTemplate"];
export const GROUP_SORTS = ["key", "n", "area", "diameter"];
export const DEFAULT_GROUPING = { by: "none", sort: "key", desc: false };

/** The experiment's grouping settings, with defaults for experiments (and backups) from before grouping existed. */
export function groupingOf(exp) {
  const g = exp?.grouping || {};
  return {
    by: GROUP_BY.includes(g.by) ? g.by : "none",
    sort: GROUP_SORTS.includes(g.sort) ? g.sort : "key",
    desc: !!g.desc,
  };
}

const fmtValue = (v) => (typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v).trim());

/** The group of one row context ({ img, eff }): a string, or null when the image has no value. */
export function groupKeyOf(by, c, tpl = null) {
  if (!by || by === "none") return null;
  if (by === "namePrefix") return namePrefix(c.img.name);
  if (by === "nameTemplate") {
    const values = tpl ? applyTemplate(tpl, c.img.name) : null;
    if (!values) return null;
    const parts = tpl.fields.filter((k) => !REPLICATE_FIELDS.has(k) && !isEmpty(values[k])).map((k) => fmtValue(values[k]));
    return parts.length ? parts.join(" · ") : null;
  }
  const v = c.eff?.[by];
  if (isEmpty(v)) return null;
  // Strains and conditions typed with different case or spaces are the same group.
  return typeof v === "string" ? v.trim().replace(/\s+/g, " ") : fmtValue(v);
}

export function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
export function sd(xs) {
  if (xs.length < 2) return null;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1));
}

/** Summary of the row contexts of one group: counts, mean ± SD of area and equivalent diameter, phenotype majority. */
export function groupSummary(items) {
  const kept = items.filter((c) => !isExcluded(c.img));
  const nExcluded = items.length - kept.length;
  const analysed = kept.filter((c) => c.img.result);
  const areas = analysed.map((c) => c.m?.areaMm2).filter(Number.isFinite);
  const diams = analysed.map((c) => c.m?.eqDiameterMm).filter(Number.isFinite);
  return {
    n: kept.length,
    nExcluded,
    nAnalysed: analysed.length,
    nComplete: analysed.filter((c) => c.img.result.klass === "complete").length,
    nIncomplete: analysed.filter((c) => c.img.result.klass === "incomplete").length,
    nNone: analysed.filter((c) => c.img.result.klass === "none").length,
    nPending: kept.length - analysed.length,
    area: { mean: mean(areas), sd: sd(areas), n: areas.length },
    diameter: { mean: mean(diams), sd: sd(diams), n: diams.length },
    phenotype: aggregatePhenotype(kept.map((c) => c.ph)),
  };
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function compareKeys(a, b) {
  const na = Number(a), nb = Number(b);
  if (a !== "" && b !== "" && Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
  return collator.compare(a, b);
}

/**
 * Splits row contexts into groups: [{ key, items, summary }]. Images without a value form the last group
 * (key null). Groups are sorted by key (natural order), size, or mean area / diameter; desc reverses. Group keys
 * are compared ignoring case, the first spelling is shown.
 */
export function groupImages(contexts, grouping, tpl = null) {
  const { by, sort, desc } = { ...DEFAULT_GROUPING, ...grouping };
  if (!by || by === "none") return [{ key: null, all: true, items: contexts, summary: groupSummary(contexts) }];
  const map = new Map();
  for (const c of contexts) {
    const key = groupKeyOf(by, c, tpl);
    const id = key == null ? "\u0000" : key.toLowerCase();
    if (!map.has(id)) map.set(id, { key, items: [] });
    map.get(id).items.push(c);
  }
  const groups = [...map.values()].map((g) => ({ ...g, summary: groupSummary(g.items) }));
  const val = (g) => sort === "n" ? g.summary.n : sort === "area" ? g.summary.area.mean : sort === "diameter" ? g.summary.diameter.mean : null;
  const cmp = (a, b) => {
    if (sort === "key") return compareKeys(a.key, b.key);
    const va = val(a), vb = val(b);
    if (va == null && vb == null) return compareKeys(a.key, b.key);
    if (va == null) return 1;
    if (vb == null) return -1;
    return va - vb || compareKeys(a.key, b.key);
  };
  const keyed = groups.filter((g) => g.key != null).sort((a, b) => (desc ? -cmp(a, b) : cmp(a, b)));
  return [...keyed, ...groups.filter((g) => g.key == null)];
}

const r = (v, d) => (v == null || !Number.isFinite(v) ? "" : Math.round(v * 10 ** d) / 10 ** d);

/** Per-group summary rows (header first) of one or more experiments: [{ exp, groups }] with groups from groupImages. */
export function groupSummaryRows(list) {
  const rows = [["experiment", "group_by", "group", "n_images", "n_analysed", "n_complete", "n_incomplete", "n_pending",
    "mean_area_mm2", "sd_area_mm2", "mean_equivalent_diameter_mm", "sd_equivalent_diameter_mm", "n_measured", "phenotype_majority", "phenotype_agreement"]];
  for (const { exp, groups, by } of list) {
    for (const g of groups) {
      const s = g.summary;
      rows.push([exp?.name ?? "", by, g.key ?? "", s.n, s.nAnalysed, s.nComplete, s.nIncomplete, s.nPending,
        r(s.area.mean, 3), r(s.area.sd, 3), r(s.diameter.mean, 3), r(s.diameter.sd, 3), s.diameter.n,
        s.phenotype?.label ?? "", s.phenotype ? `${s.phenotype.agree}/${s.phenotype.n}` : ""]);
    }
  }
  return rows;
}
