// Open a shared experiment (#/open/<folderId>, the link of the share dialog): explains the steps, then lets the
// recipient connect Google Drive and pick the experiment folder with the Google Picker (drive.file only gives
// MotilityJ the files the user chooses). On success it opens the experiment.
import * as drive from "../drive.js";
import { h } from "../dom.js";
import { t } from "../i18n.js";
import { pickerConfigured } from "../picker.js";
import { openShared } from "../sync-ui.js";

export async function render(view, { folderId }) {
  const status = h("div");
  const choose = h("button", { class: "primary", onclick: async () => {
    choose.disabled = true;
    const id = await openShared(folderId || null);
    choose.disabled = false;
    if (id) location.hash = `#/e/${id}`;
  } }, t("openChoose"));

  const usable = pickerConfigured();
  if (!usable) status.append(h("p", { class: "warn" }, t("shareNoPicker")));
  else if (!drive.isConnected()) status.append(h("p", { class: "muted small" }, t("openStep1")));
  choose.disabled = !usable;

  view.replaceChildren(
    h("div", { class: "page-head" }, h("div", null, h("h1", null, t("openTitle")), h("p", { class: "muted" }, t("openLead")))),
    h("section", { class: "card open-card" },
      h("ol", { class: "open-steps" }, h("li", null, t("openStep1")), h("li", null, t("openStep2")), h("li", null, t("openStep3"))),
      status,
      h("div", { class: "actions" }, choose, h("a", { class: "button", href: "#/help/sharing" }, t("help")))));
}
