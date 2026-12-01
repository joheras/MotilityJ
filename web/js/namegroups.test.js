// Unit tests of namegroups.js (tokens, templates, proposal, applying to metadata, grouping). Run them on
// js/namegroups.test.html, or from the console of the app: (await import("./js/namegroups.test.js")).runTests()
import { applyPlan, applyTemplate, groupImages, groupKeyOf, groupSummaryRows, groupingOf, isStructured, namePrefix, parseTemplate,
  planFromNames, proposeTemplate, tokenize, undoPlan } from "./namegroups.js";

const texts = (name) => tokenize(name).map((t) => t.text);

export function runTests() {
  const results = [];
  const eq = (name, got, want) => results.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });

  // tokens
  eq("spaces", texts("G062 a 0.5.jpg"), ["G062", "a", "0.5"]);
  eq("digit→letter boundary", texts("G103a-0.3.jpg"), ["G103", "a", "0.3"]);
  eq("identifier stays whole", texts("PAO1-B-0.3 (2).png"), ["PAO1", "B", "0.3", "(2)"]);
  eq("double spaces, decimal comma", texts("PA14  a  0,3.jpg"), ["PA14", "a", "0,3"]);
  eq("decimal comma value", tokenize("G62 b 0,3.jpg")[2].value, 0.3);
  eq("underscore prefix", texts("in_G105a-0.3.jpg"), ["in", "G105", "a", "0.3"]);
  eq("time token", tokenize("PA14_r1_t05h.jpg").map((t) => [t.kind, t.value ?? t.text]), [["id", "PA14"], ["id", "r1"], ["time", 5]]);
  eq("minutes", tokenize("A-30min.png")[1].value, 0.5);
  eq("copy kind", tokenize("G1a-0.3 (3).jpg")[3].kind, "copy");
  eq("name prefix", namePrefix("in_G105a-0.3.jpg"), "G105");
  eq("name prefix without id", namePrefix("plate-a.jpg"), "plate");

  // templates
  const tpl = parseTemplate("{strain} {bioRep} {agarPct}");
  eq("parse fields", tpl.fields, ["strain", "bioRep", "agarPct"]);
  eq("apply spaces", applyTemplate(tpl, "G062 a 0.5.jpg"), { strain: "G062", bioRep: "a", agarPct: 0.5 });
  eq("apply dashes", applyTemplate(tpl, "G103a-0.3.jpg"), { strain: "G103", bioRep: "a", agarPct: 0.3 });
  eq("copy suffix ignored", applyTemplate(tpl, "PA14-A-0.3 (2).jpg"), { strain: "PA14", bioRep: "A", agarPct: 0.3 });
  eq("decimal comma", applyTemplate(tpl, "G62 b 0,3.jpg").agarPct, 0.3);
  eq("number field needs a number", applyTemplate(tpl, "G1 a b.jpg"), null);
  eq("too many tokens", applyTemplate(tpl, "in_G105a-0.3.jpg"), null);
  eq("leading star", applyTemplate(parseTemplate("* {strain} {bioRep} {agarPct}"), "in_G105a-0.3.jpg"), { strain: "G105", bioRep: "a", agarPct: 0.3 });
  eq("trailing star", applyTemplate(parseTemplate("{strain} {bioRep} {agarPct} *"), "G107a-0.5_with_sat.jpg"), { strain: "G107", bioRep: "a", agarPct: 0.5 });
  eq("literal text", applyTemplate(parseTemplate("in_{strain}{bioRep}-{agarPct}"), "IN_G105a-0.3.jpg"), { strain: "G105", bioRep: "a", agarPct: 0.3 });
  eq("no separator before the number", texts("G16c0.3.jpg"), ["G16", "c", "0.3"]);
  eq("optional literal present", applyTemplate(parseTemplate("[in] {strain} {bioRep} {agarPct}"), "in_G105a-0.3.jpg").strain, "G105");
  eq("optional literal absent", applyTemplate(parseTemplate("[in] {strain} {bioRep} {agarPct}"), "G105a-0.3.jpg").strain, "G105");
  eq("optional literal does not eat a field", applyTemplate(parseTemplate("[in] {strain} {agarPct}"), "in_G25-0.5.jpg"), { strain: "G25", agarPct: 0.5 });
  eq("literal mismatch", applyTemplate(parseTemplate("in {strain} {bioRep} {agarPct}"), "out_G105a-0.3.jpg"), null);
  eq("skip slot", applyTemplate(parseTemplate("{strain} {_} {agarPct}"), "G1 x 0.5.jpg"), { strain: "G1", agarPct: 0.5 });
  eq("copy as technical replicate", applyTemplate(parseTemplate("{strain} {bioRep} {agarPct} {techRep}"), "PA14-A-0.3 (2).jpg").techRep, "2");
  eq("time to hours", applyTemplate(parseTemplate("{strain} {bioRep} {incubationTimeH}"), "PA14_r1_t05h.jpg"), { strain: "PA14", bioRep: "r1", incubationTimeH: 5 });
  eq("assay words", applyTemplate(parseTemplate("{strain} {assayType}"), "PAO1 swarming.jpg"), { strain: "PAO1", assayType: "swarm" });
  eq("unknown field", parseTemplate("{strain} {colour}").error, "field");
  eq("duplicate field", parseTemplate("{strain} {strain}").error, "duplicate");
  eq("no fields", parseTemplate("abc").error, "noFields");
  eq("stray brace", parseTemplate("{strain").error, "brace");

  // regex escape hatch
  const re = parseTemplate("re:^(?<strain>G\\d+)\\s*(?<bioRep>[a-c])[\\s-]*(?<agarPct>\\d+[.,]\\d+)");
  eq("regex fields", re.fields, ["strain", "bioRep", "agarPct"]);
  eq("regex apply", applyTemplate(re, "G103a-0,3.jpg"), { strain: "G103", bioRep: "a", agarPct: 0.3 });
  eq("regex no match", applyTemplate(re, "PA14 d 0.3.jpg"), null);
  eq("regex slashes", parseTemplate("/(?<strain>\\w+)/").kind, "regex");
  eq("regex bad group", parseTemplate("re:(?<colour>\\w+)").error, "field");
  eq("regex syntax", parseTemplate("re:(?<strain>").error, "regex");

  // proposal
  const names = ["G062 a 0.5.jpg", "G103a-0.3.jpg", "G105b-0.3.jpg", "G105c-0.5 (2).jpg", "G62 b 0,3.jpg", "PA14-A-0.3 (2).jpg"];
  const p = proposeTemplate(names);
  eq("proposed template", p.template, "{strain} {bioRep} {agarPct}");
  eq("proposal matches all", [p.matched, p.total], [6, 6]);
  eq("structured", isStructured(p), true);
  eq("optional prefix", proposeTemplate(["in_G1a-0.3.jpg", "G2b-0.5.jpg", "G3c-0.3.jpg", "in_G4a-0.5.jpg"]).template, "[in] {strain} {bioRep} {agarPct}");
  eq("prefix star", proposeTemplate(["in_G1a-0.3.jpg", "G2b-0.5.jpg", "G3c-0.3.jpg", "out_G4a-0.5.jpg"]).template, "* {strain} {bioRep} {agarPct}");
  eq("replicate letter despite an odd name", proposeTemplate(["G1a-0.3.jpg", "G2b-0.5.jpg", "G3c-0.3.jpg", "G4a-0.3.jpg", "G5b-0.3.jpg", "G6c-0.3.jpg", "G7a-0.3.jpg", "G8b-0.3.jpg", "G9c-0.3.jpg", "G10a-0.3.jpg", "G175pick-0.3.jpg"]).template, "{strain} {bioRep} {agarPct}");
  eq("single strain still a field", proposeTemplate(["PAO1 a 0.3.jpg", "PAO1 b 0.3.jpg", "PAO1 c 0.3.jpg"]).template, "{strain} {bioRep} {agarPct}");
  eq("constant word is literal", proposeTemplate(["plate_G1_24h.jpg", "plate_G2_48h.jpg"]).template, "plate {strain} {incubationTimeH}");
  eq("replicate number", proposeTemplate(["PA14_r1_t05h.jpg", "PA14_r2_t10h.jpg", "PAO1_r1_t05h.jpg"]).template, "{strain} {bioRep} {incubationTimeH}");
  eq("unstructured", isStructured(proposeTemplate(["IMG_0001.jpg", "photo.png"])), false);

  // applying to metadata
  const imgs = [
    { id: "1", name: "G062 a 0.5.jpg", meta: {}, notes: "" },
    { id: "2", name: "G103b-0.3.jpg", meta: { strain: "PA14 typed" }, notes: "" },
    { id: "3", name: "IMG_1.jpg", meta: {}, notes: "" },
  ];
  const plan = planFromNames(imgs, tpl, ["strain", "agarPct"]);
  eq("plan statuses", plan.map((r) => r.changes.map((c) => c.status)), [["set", "set"], ["hand", "set"], []]);
  const { changed, undo } = applyPlan(plan);
  eq("applied", imgs.map((i) => [i.meta.strain ?? null, i.meta.agarPct ?? null]), [["G062", 0.5], ["PA14 typed", 0.3], [null, null]]);
  eq("changed images", changed.map((i) => i.id), ["1", "2"]);
  eq("name values recorded", imgs[0].nameMeta, { strain: "G062", agarPct: 0.5 });
  eq("re-apply from name is an update", planFromNames([{ ...imgs[0], name: "G063 a 0.5.jpg" }], tpl, ["strain"])[0].changes[0].status, "update");
  eq("hand edit is kept", planFromNames([{ ...imgs[0], meta: { ...imgs[0].meta, strain: "mine" } }], tpl, ["strain"])[0].changes[0].status, "hand");
  eq("overwrite", planFromNames(imgs, tpl, ["strain"], { overwrite: true })[1].changes[0].status, "overwrite");
  imgs[0].meta.agarPct = 0.7; // edited by hand after applying: kept by the undo
  undoPlan(imgs, undo);
  eq("undo", imgs.map((i) => [i.meta.strain ?? null, i.meta.agarPct ?? null, i.nameMeta ?? null]), [[null, 0.7, null], ["PA14 typed", null, null], [null, null, null]]);

  // grouping
  const ctx = (name, strain, area, klass = "incomplete", ph = null) => ({ img: { name, result: klass ? { klass } : null }, eff: { strain, agarPct: 0.3 },
    m: area == null ? null : { areaMm2: area, eqDiameterMm: 2 * Math.sqrt(area / Math.PI) }, ph });
  const pos = { level: "positive", label: "+" }, neg = { level: "negative", label: "−" };
  const rows = [ctx("G10 a 0.3.jpg", "G10", 100, "incomplete", pos), ctx("G2 a 0.3.jpg", "G2", 50, "complete", neg), ctx("G2 b 0.3.jpg", "g2 ", 70, "incomplete", neg),
    ctx("x.jpg", null, null, null), ctx("G10 b 0.3.jpg", "G10", 300, "incomplete", pos)];
  const byStrain = groupImages(rows, { by: "strain" });
  eq("natural key order, missing last", byStrain.map((g) => g.key), ["G2", "G10", null]);
  eq("case-insensitive groups", byStrain[0].summary.n, 2);
  eq("counts", ["n", "nComplete", "nIncomplete", "nPending"].map((k) => byStrain[2].summary[k]), [1, 0, 0, 1]);
  eq("mean ± SD area", [byStrain[1].summary.area.mean, Math.round(byStrain[1].summary.area.sd * 1000) / 1000], [200, 141.421]);
  eq("phenotype majority", byStrain[0].summary.phenotype.label, "−");
  eq("sort by area desc", groupImages(rows, { by: "strain", sort: "area", desc: true }).map((g) => g.key), ["G10", "G2", null]);
  eq("sort by n", groupImages(rows, { by: "strain", sort: "n" }).map((g) => g.key), ["G2", "G10", null]);
  eq("numeric keys", groupImages([ctx("a", "10", 1), ctx("b", "9", 1)], { by: "strain" }).map((g) => g.key), ["9", "10"]);
  eq("name prefix group", groupKeyOf("namePrefix", rows[0]), "G10");
  eq("template sample group", groupKeyOf("nameTemplate", rows[0], tpl), "G10 · 0.3");
  eq("no grouping", groupImages(rows, { by: "none" }).length, 1);
  eq("grouping defaults", groupingOf({}), { by: "none", sort: "key", desc: false });
  eq("grouping invalid", groupingOf({ grouping: { by: "colour", sort: "x" } }).by, "none");
  const sum = groupSummaryRows([{ exp: { name: "E" }, by: "strain", groups: byStrain }]);
  eq("summary rows", [sum.length, sum[1].slice(0, 4)], [4, ["E", "strain", "G2", 2]]);

  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed, results };
}

/** Parses a list of names with the proposed (or given) template: { template, total, matched, unmatched: [names] }. */
export function parseReport(names, template = null) {
  const prop = proposeTemplate(names);
  const tpl = parseTemplate(template || prop?.template || "");
  const unmatched = names.filter((n) => !applyTemplate(tpl, n));
  return { template: template || prop?.template, total: names.length, matched: names.length - unmatched.length, unmatched };
}
