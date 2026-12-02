// Google Picker (https://developers.google.com/drive/picker): with the drive.file scope, MotilityJ can only open
// Drive files that it created for this account or that the user picks here. Used to open experiments that other
// people shared (js/pages/open.js, js/sync-ui.js). Needs PICKER_API_KEY and GOOGLE_APP_ID in js/config.js
// (empty = the feature is hidden); see docs/google-drive.md for how to create a restricted API key.
import { GOOGLE_APP_ID, PICKER_API_KEY } from "./config.js";
import * as drive from "./drive.js";

const GAPI_URL = "https://apis.google.com/js/api.js";
const FOLDER_MIME = "application/vnd.google-apps.folder";
const BUNDLE_MIME = "application/vnd.motilityj+json"; // = sync.js BUNDLE_MIME

export function pickerConfigured() {
  try { return Boolean(PICKER_API_KEY && GOOGLE_APP_ID) && drive.isConfigured(); } catch { return false; }
}

let loading = null;
function loadPicker() {
  if (window.google?.picker) return Promise.resolve(window.google.picker);
  loading ??= new Promise((resolve, reject) => {
    const ready = () => window.gapi.load("picker", { callback: () => resolve(window.google.picker), onerror: () => reject(new Error("The Google Picker did not load.")) });
    if (window.gapi?.load) return ready();
    const s = document.createElement("script");
    s.src = GAPI_URL;
    s.async = true;
    s.onload = ready;
    s.onerror = () => reject(new drive.DriveError("offline", "Cannot load the Google Picker. Check the connection (or an ad/tracker blocker) and try again."));
    document.head.appendChild(s);
  }).catch((e) => { loading = null; throw e; });
  return loading;
}

function show(build) {
  return new Promise((resolve, reject) => {
    loadPicker().then((picker) => {
      const builder = new picker.PickerBuilder()
        .setOAuthToken(drive.getAccessToken())
        .setDeveloperKey(PICKER_API_KEY)
        .setAppId(GOOGLE_APP_ID)
        .setOrigin(window.location.origin)
        .setCallback((data) => {
          const action = data[picker.Response.ACTION];
          if (action === picker.Action.PICKED) resolve((data[picker.Response.DOCUMENTS] || []).map((d) => ({ id: d[picker.Document.ID], name: d[picker.Document.NAME], mimeType: d[picker.Document.MIME_TYPE] })));
          else if (action === picker.Action.CANCEL) resolve(null);
        });
      build(builder, picker);
      builder.build().setVisible(true);
    }, reject);
  });
}

/** Lets the user pick an experiment folder. With folderId (share link) only that folder is offered. */
export function pickFolder({ folderId = null, title = "" } = {}) {
  return show((b, p) => {
    if (title) b.setTitle(title);
    const view = (v) => v.setIncludeFolders(true).setSelectFolderEnabled(true).setMimeTypes(FOLDER_MIME).setMode(p.DocsViewMode.LIST);
    if (folderId) {
      b.addView(view(new p.DocsView(p.ViewId.FOLDERS)).setFileIds(folderId));
    } else {
      b.addView(view(new p.DocsView(p.ViewId.FOLDERS)).setOwnedByMe(false)); // shared with me
      b.addView(view(new p.DocsView(p.ViewId.FOLDERS)));
    }
  });
}

/** Lets the user pick ONE shared experiment: its single "<name>.motilityj" file (sync.js BUNDLE_MIME). One selection
 *  is enough: with drive.file, Google then gives MotilityJ access to that file, which holds the whole experiment.
 *  fileId: the file of a share link (also accepts the experiment folder of older links: its file is shown). */
export function pickBundle({ fileId = null, title = "" } = {}) {
  return show((b, p) => {
    if (title) b.setTitle(title);
    const view = () => new p.DocsView(p.ViewId.DOCS).setMimeTypes(BUNDLE_MIME).setIncludeFolders(false).setMode(p.DocsViewMode.LIST);
    if (fileId) {
      b.addView(view().setFileIds(fileId));
      b.addView(view().setParent(fileId)); // an experiment folder (older links)
    } else {
      b.addView(view().setOwnedByMe(false)); // shared with me
      b.addView(view());
    }
  });
}

/** Lets the user pick the files inside a shared folder (grants drive.file access to each of them). */
export function pickFilesIn(folderId, { title = "" } = {}) {
  return show((b, p) => {
    if (title) b.setTitle(title);
    b.enableFeature(p.Feature.MULTISELECT_ENABLED);
    b.addView(new p.DocsView(p.ViewId.DOCS).setParent(folderId).setIncludeFolders(false).setMode(p.DocsViewMode.LIST));
  });
}
