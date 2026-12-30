// Hook for js/analyze.js. Deep-Motility is the default analyzer (settings.analyzer, "deepmotility" unless the
// user chose "builtin" in Settings). The first analysis downloads its models once (progress shown in the analysis
// overlay); when that is impossible (unsupported browser, offline, download error) it returns null so that the
// built-in analyzer runs, and says why once per session.
import * as db from "../db.js";
import { t } from "../i18n.js";
import { toast } from "../ui.js";
import { analyzeImageDM, dmSupported, isModelCached, loadModel, TOTAL_BYTES } from "./index.js";

let ready = null;   // Promise<boolean>: models available in this session
let warned = false; // the fallback is announced once per session, not once per image

const fallback = (key, extra = {}) => {
  if (!warned) { warned = true; toast(t(key, extra), "error"); }
  return null;
};

/** Lets the next analysis try the models again (the browser came back online). */
export function retryWhenOnline() { ready = null; warned = false; }
if (typeof addEventListener === "function") addEventListener("online", retryWhenOnline);

function ensureReady(onProgress) {
  // Offline is a passing state: it is not remembered, so the next image is analysed with the real models
  // once the network is back, instead of silently using the built-in analyzer until the app is reloaded.
  ready ??= (async () => {
    if (await isModelCached()) { await loadModel(); return true; }
    if (!navigator.onLine) { ready = null; return false; }
    const label = t("dmAutoDownloading", { mb: (TOTAL_BYTES / 1e6).toFixed(0) });
    onProgress?.(0, label);
    await loadModel((f) => onProgress?.(f, label));
    return true;
  })().catch((e) => { console.error(e); ready = null; throw e; });
  return ready;
}

export async function analyzeWithDeepMotility(imageData, onProgress, plate = null) {
  const st = await db.getSettings().catch(() => null);
  if ((st?.analyzer ?? "deepmotility") !== "deepmotility") return null;
  if (!dmSupported()) return fallback("dmFallbackUnsupported");
  try {
    if (!(await ensureReady(onProgress))) return fallback("dmFallbackOffline");
  } catch (e) {
    return fallback("dmFallbackDownload", { msg: e.message || e });
  }
  try {
    return await analyzeImageDM(imageData, { onProgress, plate });
  } catch (e) {
    console.error(e);
    return fallback("dmFailed", { msg: e.message || e });
  }
}
