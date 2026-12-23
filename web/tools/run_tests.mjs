// Runs every test that needs no browser: js/*.test.js and tools/*.test.js (each exports runTests()).
//   node web/tools/run_tests.mjs
// js/drive.mock-test.html (Google sign-in, uploads and synchronisation) has to be opened in a browser.
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const web = new URL("../", import.meta.url);
const files = ["js/", "tools/"].flatMap((dir) => readdirSync(fileURLToPath(new URL(dir, web))).filter((f) => f.endsWith(".test.js")).sort().map((f) => dir + f));

const { log } = console;
console.log = console.table = () => {}; // some suites print their own tables
let failed = 0, total = 0;
for (const file of files) {
  try {
    const { results } = await (await import(new URL(file, web))).runTests();
    const bad = results.filter((r) => !r.ok);
    total += results.length;
    failed += bad.length;
    log(`${bad.length ? "FAIL" : "ok  "} ${file}: ${results.length - bad.length}/${results.length}`);
    for (const r of bad) log(`     - ${r.name}`, r.got ?? r.detail ?? "", r.want === undefined ? "" : `(expected ${r.want})`);
    if (!results.length) { failed++; log("     - no tests were run"); }
  } catch (e) {
    failed++;
    log(`FAIL ${file}: ${e.stack || e}`);
  }
}
log(failed ? `${failed} failed` : `All ${total} tests passed`);
process.exit(failed || !files.length ? 1 : 0);
