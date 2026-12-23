// Settings: plate diameter, optional manual scale, analyzer, phenotype rule sets, storage.
import * as db from "../db.js";
import { h } from "../dom.js";
import { t } from "../i18n.js";
import { isPersisted, requestPersistence } from "../pwa.js";
import { analyzerSection } from "../deepmotility/settings-section.js";
import { phenotypeSettingsSection } from "../phenotype-ui.js";
import { THEMES, getTheme, setTheme } from "../theme.js";
import { confirmDialog, showError, toast } from "../ui.js";

export async function render(view, _params, ctx) {
  const st = ctx.settings;
  const diameter = h("input", { type: "number", min: 1, max: 1000, step: "any", required: true, value: String(st.plateDiameterMm) });
  const manual = h("input", { type: "number", min: 0, step: "any", placeholder: t("manualScalePlaceholder"), value: st.manualPxPerMm > 0 ? String(st.manualPxPerMm) : "" });
  const fileScale = h("input", { type: "checkbox", checked: !!st.useFileScale });

  const form = h("form", { class: "card settings-card", onsubmit: async (e) => {
    e.preventDefault();
    const d = Number(diameter.value), m = manual.value.trim() === "" ? null : Number(manual.value);
    if (!(d > 0)) return toast(t("invalidDiameter"), "error");
    if (m != null && !(m > 0)) return toast(t("invalidScale"), "error");
    ctx.settings = { ...ctx.settings, plateDiameterMm: d, manualPxPerMm: m, useFileScale: fileScale.checked }; // ctx: the analyzer card may have changed it
    try { await db.saveSettings(ctx.settings); toast(t("settingsSaved"), "ok"); } catch (err) { showError(err); }
  } },
  h("h2", null, t("measurement")),
  h("div", { class: "form-grid" },
    h("label", null, t("plateDiameter"), diameter, h("span", { class: "small" }, t("plateDiameterHelp"))),
    h("label", null, t("manualScale"), manual, h("span", { class: "small" }, t("manualScaleHelp")))),
  h("label", { class: "check" }, fileScale, h("span", null, t("useFileScale"))),
  h("p", { class: "muted small" }, t("useFileScaleHelp")),
  h("div", { class: "actions" }, h("button", { class: "primary", type: "submit" }, t("save"))));

  const persisted = await isPersisted();
  let usage = "";
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.usage != null) usage = t("storageUsage", { mb: (est.usage / 1048576).toFixed(1) });
  } catch { /* ignore */ }
  const persistLine = h("p", null, t("storageState"), " ",
    persisted === null ? t("unknown") : persisted ? h("b", null, t("persistent")) : h("span", null, t("bestEffort"), " ",
      h("button", { class: "link", onclick: async () => { toast((await requestPersistence()) ? t("persistGranted") : t("persistDenied")); render(view, _params, ctx); } }, t("askKeep"))),
    usage ? ` ${usage}` : "");

  const storage = h("section", { class: "card" },
    h("h2", null, t("storage")),
    h("p", { class: "muted" }, t("storageLead")),
    persistLine,
    h("div", { class: "actions" },
      h("button", { class: "danger", onclick: async () => {
        try {
          const { clearLocalData, engine } = await import("../sync-app.js");
          const synced = (await engine.states()).length > 0;
          if (await confirmDialog(t("deleteAllConfirm") + (synced ? ` ${t("deleteAllSynced")}` : ""), { ok: t("deleteAll"), danger: true })) {
            await clearLocalData();
            toast(t("deletedAll"), "ok");
          }
        } catch (e) { showError(e); }
      } }, t("deleteAll"))));

  view.replaceChildren(h("div", { class: "page-head" }, h("h1", null, t("settings"))), h("div", { class: "settings-page" }, form, appearanceCard(), await analyzerSection(ctx), phenotypeSettingsSection(ctx), storage));
}

/** Appearance: light, dark or like the system (stored on this device, see theme.js). */
function appearanceCard() {
  const current = getTheme();
  return h("section", { class: "card" },
    h("h2", null, t("appearance")),
    h("div", { class: "theme-choices", role: "radiogroup" }, THEMES.map((th) =>
      h("label", { class: "check" },
        h("input", { type: "radio", name: "theme", value: th, checked: th === current, onchange: () => setTheme(th) }),
        t(`theme_${th}`)))),
    h("p", { class: "small muted" }, t("appearanceHelp")));
}
