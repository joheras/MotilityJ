// Help: one page, one card per section, with a grouped table of contents and a box that filters the sections
// by what you type. The sections themselves are the help_<id>_title / help_<id>_html strings of js/i18n.js and
// of the *-strings.js of each feature.
import { h } from "../dom.js";
import { t } from "../i18n.js";
import { canInstall, isPersisted, isStandalone, promptInstall } from "../pwa.js";

// Grouped so that 23 cards can be found: first getting started, then measuring one plate, then what is made
// of the measurements, then the files and the data. "When a result looks wrong" closes the measuring group,
// which is where people go looking for it.
const GROUPS = [
  { title: "helpGroupStart", ids: ["workflow", "photos", "capture", "install"] },
  { title: "helpGroupMeasure", ids: ["review", "sam", "deepmotility", "area", "measures", "problems"] },
  { title: "helpGroupResults", ids: ["metadata", "names", "isolates", "phenotype", "compare", "series", "figure", "charts"] },
  { title: "helpGroupData", ids: ["formats", "settings", "sync", "sharing", "privacy"] },
];
const SECTIONS = GROUPS.flatMap((g) => g.ids);

/** Plain text of a section, for the filter: its title plus its body without the tags. */
const textOf = (id) => `${t(`help_${id}_title`)} ${t(`help_${id}_html`).replace(/<[^>]+>/g, " ")}`.toLowerCase();

export async function render(view, { section }) {
  const install = h("div");
  if (isStandalone()) install.append(h("p", { class: "ok" }, t("usingInstalled")));
  else if (canInstall()) install.append(h("p", null, h("button", { class: "primary", onclick: promptInstall }, t("installApp"))));
  const persisted = await isPersisted();

  const cards = new Map(SECTIONS.map((id) => [id, h("section", { id: `help-${id}`, class: "card" },
    h("h2", null, t(`help_${id}_title`)),
    h("div", { html: t(`help_${id}_html`) }),
    id === "install" ? [install, h("p", { class: "small muted" }, t("storageState"), " ", persisted === null ? t("unknown") : persisted ? t("persistent") : t("bestEffort"), ".")] : null)]));
  const links = new Map(SECTIONS.map((id) => [id, h("a", { href: `#/help/${id}` }, t(`help_${id}_title`))]));

  const groups = GROUPS.map((g) => h("div", { class: "help-group" },
    h("b", { class: "help-group-title" }, t(g.title)), g.ids.map((id) => links.get(id))));

  const count = h("p", { class: "small muted help-count", role: "status" });
  const search = h("input", { type: "search", class: "help-search", placeholder: t("helpSearch"), "aria-label": t("helpSearch"),
    oninput: () => filter(search.value) });

  function filter(q) {
    const needle = q.trim().toLowerCase();
    const hits = SECTIONS.filter((id) => !needle || textOf(id).includes(needle));
    for (const id of SECTIONS) {
      const on = hits.includes(id);
      cards.get(id).hidden = !on;
      links.get(id).hidden = !on;
    }
    for (const g of groups) g.hidden = !g.querySelector("a:not([hidden])");
    count.textContent = !needle ? "" : hits.length ? t("helpFound", { n: hits.length }) : t("helpFoundNone", { q });
  }

  const toc = h("nav", { class: "help-toc", "aria-label": t("help") }, search, groups);

  view.replaceChildren(
    h("div", { class: "page-head" }, h("div", null, h("h1", null, t("help")), h("p", { class: "muted lead" }, t("helpLead")))),
    h("div", { class: "help-page" }, toc, h("div", { class: "help-body" }, count, ...cards.values())));
  if (section) requestAnimationFrame(() => document.getElementById(`help-${section}`)?.scrollIntoView({ block: "start" }));
}
