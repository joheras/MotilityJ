// MotilityJ web: app shell (top bar with Drive status, update banner), hash router and boot.
import * as db from "./db.js";
import { h, s } from "./dom.js";
import { driveEnabled, driveStatusButton } from "./drive-ui.js";
import { t } from "./i18n.js";
import { applyUpdate, canInstall, onPwaChange, promptInstall, registerServiceWorker, updateAvailable } from "./pwa.js";
import { THEMES, applyTheme, getTheme, onThemeChange, setTheme } from "./theme.js";
import { startSync } from "./sync-app.js";
import { startInviteNotices } from "./sync-ui.js";
import { showError } from "./ui.js";
import * as capturePage from "./pages/capture.js";
import * as experimentPage from "./pages/experiment.js";
import * as experimentsPage from "./pages/experiments.js";
import * as helpPage from "./pages/help.js";
import * as inboxPage from "./pages/inbox.js";
import * as isolatesPage from "./pages/isolates.js";
import * as openPage from "./pages/open.js";
import * as reviewPage from "./pages/review.js";
import * as seriesPage from "./pages/series.js";
import * as settingsPage from "./pages/settings.js";

const ROUTES = [
  [/^\/?$/, experimentsPage, () => ({})],
  [/^\/e\/([^/]+)\/?$/, experimentPage, (m) => ({ expId: m[1] })],
  [/^\/e\/([^/]+)\/i\/([^/]+)\/?$/, reviewPage, (m) => ({ expId: m[1], imageId: m[2] })],
  [/^\/e\/([^/]+)\/s\/([^/]+)\/?$/, seriesPage, (m) => ({ expId: m[1], seriesId: m[2] })],
  [/^\/capture\/?$/, capturePage, () => ({})],
  [/^\/inbox(?:\/([^/]+))?\/?$/, inboxPage, (m) => ({ expId: m[1] })],
  [/^\/e\/([^/]+)\/isolates\/?$/, isolatesPage, (m) => ({ expId: m[1] })],
  [/^\/isolates\/?$/, isolatesPage, () => ({})],
  [/^\/open(?:\/([^/]+))?\/?$/, openPage, (m) => ({ folderId: m[1] })],
  [/^\/settings\/?$/, settingsPage, () => ({})],
  [/^\/help(?:\/([\w-]+))?\/?$/, helpPage, (m) => ({ section: m[1] })],
];

const ctx = { settings: null };
let cleanup = null;
let token = 0;

function topbar() {
  const install = h("button", { class: "small", onclick: promptInstall, title: t("installHint") }, t("install"));
  // Theme: cycles automatic (system) -> light -> dark.
  // Icons drawn in SVG (the ◐ ☀ ☾ characters are missing or tiny in some fonts).
  const ICON = {
    auto: () => s("svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true" },
      s("circle", { cx: 12, cy: 12, r: 8, fill: "none", stroke: "currentColor", "stroke-width": 2 }),
      s("path", { d: "M12 4a8 8 0 0 1 0 16z", fill: "currentColor" })),
    light: () => s("svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true", fill: "none", stroke: "currentColor", "stroke-width": 2, "stroke-linecap": "round" },
      s("circle", { cx: 12, cy: 12, r: 4 }),
      s("path", { d: "M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" })),
    dark: () => s("svg", { viewBox: "0 0 24 24", width: 18, height: 18, "aria-hidden": "true" },
      s("path", { d: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z", fill: "currentColor" })),
  };
  const theme = h("button", { class: "small ghost theme-toggle",
    onclick: () => setTheme(THEMES[(THEMES.indexOf(getTheme()) + 1) % THEMES.length]) });
  const showTheme = (th) => {
    theme.replaceChildren(ICON[th]());
    theme.title = `${t("theme")}: ${t(`theme_${th}`)} (${t("themeHint")})`;
    theme.setAttribute("aria-label", theme.title);
  };
  showTheme(getTheme());
  onThemeChange(showTheme);
  const links = [["#/", t("experiments"), "nav-experiments"], ["#/capture", h("span", null, "📷 ", t("capture")), "nav-capture"],
    driveEnabled() ? ["#/inbox", t("inbox"), "nav-inbox"] : null, ["#/settings", t("settings"), ""], ["#/help", t("help"), ""]]
    .filter(Boolean)
    .map(([href, label, cls]) => h("a", { href, class: ["topbar-link", cls] }, label));
  const bar = h("header", { class: "topbar" },
    h("a", { href: "#/", class: "brand" }, h("span", { class: "logo", "aria-hidden": "true" }, "◉"), " MotilityJ"),
    h("nav", { class: "topbar-user" }, install, ...links, driveStatusButton(), theme,
      h("span", { class: "tag topbar-offline", title: t("dataLocalHint") }, t("dataLocal"))));
  const banner = h("div", { class: "update-banner", role: "status" }, t("updateAvailable"),
    h("button", { class: "small primary", onclick: applyUpdate }, t("reload")));
  const sync = () => {
    install.hidden = !canInstall();
    banner.hidden = !updateAvailable();
  };
  onPwaChange(sync);
  sync();
  return { bar, banner, links };
}

async function route(view, links) {
  const path = location.hash.replace(/^#/, "") || "/";
  const my = ++token;
  try { cleanup?.(); } catch (e) { console.error(e); }
  cleanup = null;
  let page = null, params = {};
  for (const [re, mod, args] of ROUTES) {
    const m = path.match(re);
    if (m) { page = mod; params = args(m.map((x) => (x == null ? x : decodeURIComponent(x)))); break; }
  }
  if (!page) { location.replace("#/"); return; }
  for (const a of links) {
    const target = a.getAttribute("href").slice(1);
    a.classList.toggle("active", target === "/" ? (path === "/" || path.startsWith("/e/") || path.startsWith("/isolates")) : path.startsWith(target));
  }
  try { ctx.settings = await db.getSettings(); } catch (e) { console.error(e); } // a restore may have added phenotype rule sets
  if (my !== token) return;
  const el = h("div", { class: "page" });
  view.replaceChildren(el);
  window.scrollTo(0, 0);
  try {
    const c = await page.render(el, params, ctx);
    if (my !== token) { if (typeof c === "function") c(); return; }
    cleanup = typeof c === "function" ? c : null;
  } catch (e) {
    showError(e);
    el.replaceChildren(h("p", { class: "error" }, e.message || String(e)));
  }
}

async function boot() {
  applyTheme();
  registerServiceWorker();
  const { bar, banner, links } = topbar();
  const main = h("main");
  const view = h("div", { class: "view" });
  main.append(view);
  const footer = h("footer", { class: "footer muted small" }, "MotilityJ · ", h("a", { href: "#/help" }, t("help")), " · ",
    h("a", { href: "privacy.html" }, t("legalPrivacy")), " · ", h("a", { href: "terms.html" }, t("legalTerms")), " · ",
    h("a", { href: "https://github.com/joheras/MotilityJ", target: "_blank", rel: "noreferrer" }, t("sourceCode")));
  document.getElementById("app").replaceChildren(bar, banner, main, footer);
  try {
    ctx.settings = await db.getSettings();
  } catch (e) {
    view.replaceChildren(h("div", { class: "center" }, h("p", { class: "error" }, t("storageUnavailable"), " ", e.message || "")));
    return;
  }
  startSync(); // Drive synchronisation triggers (nothing runs unless Drive is configured and connected)
  startInviteNotices(); // "X shared an experiment with you"
  window.addEventListener("hashchange", () => route(view, links));
  await route(view, links);
}

boot();
