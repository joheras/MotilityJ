// Service worker of MotilityJ web. GENERATED from tools/sw.template.js by tools/build_sw.py, which
// fills in the list of app files and a version hash of their content: run it after changing any file.
// It precaches the whole app so that it starts and analyses images offline. Each version has its own
// cache; a new version waits until the page asks it to take over ("Reload" in the app).
const VERSION = "6f86ed2996d7";
const FILES = [
 "css/styles.css",
 "icons/apple-touch-icon.png",
 "icons/favicon-48.png",
 "icons/icon-192.png",
 "icons/icon-512.png",
 "icons/maskable-512.png",
 "index.html",
 "js/analysis/core.js",
 "js/analysis/eval.html",
 "js/analysis/index.js",
 "js/analysis/models.json",
 "js/analysis/tools/quality_probe.mjs",
 "js/analysis/worker.js",
 "js/analyze.js",
 "js/app.js",
 "js/bulk-edit-link.js",
 "js/chart-compare.js",
 "js/chart-kinetics.js",
 "js/chart-strings.js",
 "js/chart-ui.js",
 "js/chart.js",
 "js/chart.test.html",
 "js/chart.test.js",
 "js/columns.js",
 "js/compare-ui.js",
 "js/compare.js",
 "js/compare.test.html",
 "js/compare.test.js",
 "js/config.js",
 "js/db.js",
 "js/deepmotility/analyzer.js",
 "js/deepmotility/eval.html",
 "js/deepmotility/files.js",
 "js/deepmotility/index.js",
 "js/deepmotility/review-tool.js",
 "js/deepmotility/settings-section.js",
 "js/deepmotility/strings.js",
 "js/deepmotility/worker.js",
 "js/dom.js",
 "js/drive-ui.js",
 "js/drive.js",
 "js/drive.mock-test.html",
 "js/edit-icons.js",
 "js/exif.js",
 "js/export.js",
 "js/figure-strings.js",
 "js/figure-ui.js",
 "js/figure.js",
 "js/figure.test.html",
 "js/figure.test.js",
 "js/geometry.js",
 "js/i18n.js",
 "js/images.js",
 "js/isolates-strings.js",
 "js/isolates.js",
 "js/isolates.test.html",
 "js/isolates.test.js",
 "js/mask-edit.js",
 "js/mask-edit.test.html",
 "js/mask-edit.test.js",
 "js/measure.js",
 "js/measure.test.html",
 "js/measure.test.js",
 "js/metadata-ui.js",
 "js/metadata.js",
 "js/namegroups-strings.js",
 "js/namegroups-ui.js",
 "js/namegroups.js",
 "js/namegroups.test.html",
 "js/namegroups.test.js",
 "js/onesc.js",
 "js/outline.test.html",
 "js/outline.test.js",
 "js/pages/capture.js",
 "js/pages/experiment.js",
 "js/pages/experiments.js",
 "js/pages/help.js",
 "js/pages/inbox.js",
 "js/pages/isolates.js",
 "js/pages/open.js",
 "js/pages/review.js",
 "js/pages/series.js",
 "js/pages/settings.js",
 "js/phenotype-adapter.js",
 "js/phenotype-strings.js",
 "js/phenotype-ui.js",
 "js/phenotype.js",
 "js/phenotype.test.html",
 "js/phenotype.test.js",
 "js/picker.js",
 "js/pwa.js",
 "js/quality-ui.js",
 "js/quality.js",
 "js/region-strings.js",
 "js/region-tools.js",
 "js/sam/eval.html",
 "js/sam/files.js",
 "js/sam/index.js",
 "js/sam/worker.js",
 "js/series-export.js",
 "js/series-ui.js",
 "js/series.js",
 "js/stats.js",
 "js/stats.test-data.js",
 "js/stats.test.html",
 "js/stats.test.js",
 "js/sync-app.js",
 "js/sync-strings.js",
 "js/sync-ui.js",
 "js/sync.js",
 "js/theme.js",
 "js/thumbs.js",
 "js/tiff.js",
 "js/tiff.test.html",
 "js/tiff.test.js",
 "js/ui.js",
 "js/version.js",
 "js/xlsx.js",
 "manifest.webmanifest",
 "privacy.html",
 "terms.html"
];
const CACHE = `motilityj-${VERSION}`;
const scope = new URL(self.registration.scope);
const urlOf = (path) => new URL(path, scope).href;
const PRECACHED = new Set(FILES.map(urlOf));
const INDEX = urlOf("index.html");

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Bypass the HTTP cache: GitHub Pages lets browsers reuse files for 10 minutes.
    await cache.addAll(FILES.map((f) => new Request(urlOf(f), { cache: "reload" })));
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith("motilityj-") && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
  if (event.data === "version") event.source?.postMessage({ version: VERSION });
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== scope.origin) return;
  url.search = "";
  url.hash = "";
  // The app uses hash URLs: every page is index.html.
  const key = req.mode === "navigate" && url.href.startsWith(scope.href) ? INDEX
    : url.href === scope.href ? INDEX : PRECACHED.has(url.href) ? url.href : null;
  if (!key) return;
  event.respondWith((async () => {
    const cached = await caches.match(key, { cacheName: CACHE });
    return cached ?? fetch(req);
  })());
});
