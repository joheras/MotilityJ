// Unit tests of the pieces that decide whether an outline is worth checking, and of the two things that are
// settled before an image is measured: the plate circle the user corrected, and the cut around the dish.
// Run them on js/outline.test.html, or from the console of the app:
//   (await import("./js/outline.test.js")).runTests()
import { analyzeGray, outlineDoubt, R } from "./analysis/core.js";
import { cutAroundPlate } from "./images.js";
import { REVIEW_OUTSIDE, REVIEW_OUTSIDE_BAD, needsReview, reviewIsBad, reviewReason } from "./thumbs.js";

// Node has no ImageData; the browser's own is used when there is one.
globalThis.ImageData ??= class {
  constructor(a, b, c) {
    if (typeof a === "number") { this.width = a; this.height = b; this.data = new Uint8ClampedArray(4 * a * b); }
    else { this.data = a; this.width = b; this.height = c ?? a.length / 4 / b; }
  }
};

const models = await (typeof process === "object" && process.versions?.node
  ? import("node:fs").then((fs) => JSON.parse(fs.readFileSync(new URL("./analysis/models.json", import.meta.url), "utf8")))
  : fetch(new URL("./analysis/models.json", import.meta.url)).then((r) => r.json()));

/** A plate photo: dark background, a bright dish of radius r, and a growth disc of radius gr at the centre. */
function platePhoto(W, H, r, gr) {
  const g = new Float32Array(W * H).fill(20);
  const cx = W / 2, cy = H / 2;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - cx + 0.5, y - cy + 0.5);
    if (d <= r) g[y * W + x] = d <= gr ? 230 : 120;
  }
  return g;
}

export function runTests() {
  const results = [];
  const is = (name, got, want) => results.push({ name, ok: Object.is(got, want), got, want });
  const close = (name, got, want, tol) => results.push({ name, ok: got != null && Math.abs(got - want) <= tol, got, want });

  // ------------------------------------------------- outlineDoubt: what the segmenter thinks of its outline
  {
    const n = 100;
    const inside = new Uint8Array(n).fill(1);
    const mask = new Uint8Array(n);
    for (let i = 0; i < 50; i++) mask[i] = 1;

    const decided = new Float32Array(n);
    for (let i = 0; i < n; i++) decided[i] = i < 50 ? 0.99 : 0.01;
    const clean = outlineDoubt(decided, mask, inside);
    close("a decided outline: nothing outside it", clean.outsideP, 0.01, 1e-9);
    is("a decided outline: nothing ambiguous", clean.ambiguous, 0);

    const missed = new Float32Array(decided);
    for (let i = 50; i < 60; i++) missed[i] = 0.9; // growth the outline leaves out
    close("growth outside the outline raises outsideP", missed.length && outlineDoubt(missed, mask, inside).outsideP, (10 * 0.9 + 40 * 0.01) / 50, 1e-9);

    const unsure = new Float32Array(n).fill(0.5);
    is("an undecided plate is all ambiguous", outlineDoubt(unsure, mask, inside).ambiguous, 1);

    // Pixels outside the plate are not counted at all.
    const half = new Uint8Array(n);
    for (let i = 0; i < 50; i++) half[i] = 1; // only the masked half is inside the plate
    is("outside the plate does not count", outlineDoubt(missed, mask, half).outsideP, 0);
  }

  // ------------------------------------------------- which results are flagged for checking
  {
    const auto = (over, extra = {}) => ({ klass: "incomplete", confidence: 0.99, doubt: { outsideP: over, ambiguous: 0 }, ...extra });
    is("a clean outline is not flagged", reviewReason(auto(0.001)), null);
    is("growth outside the outline is flagged", reviewReason(auto(REVIEW_OUTSIDE)), "outline");
    is("a lot of it is flagged firmly", reviewIsBad(auto(REVIEW_OUTSIDE_BAD)), true);
    is("a little of it is only a hint", reviewIsBad(auto(REVIEW_OUTSIDE)), false);
    is("an unsure class is flagged too", reviewReason({ klass: "complete", confidence: 0.6 }), "class");
    is("the outline comes first", reviewReason(auto(0.2, { confidence: 0.6 })), "outline");
    is("an edited result is never flagged", reviewReason(auto(0.2, { edited: true })), null);
    is("a confirmed result is never flagged", reviewReason(auto(0.2, { checked: true })), null);
    is("a complete plate has no outline to doubt", reviewReason({ klass: "complete", confidence: 0.99, doubt: { outsideP: 0.2 } }), null);
    is("a plate with no growth is not flagged", reviewReason({ klass: "none", confidence: null, doubt: { outsideP: 0.2 } }), null);
    is("an old result without the measure keeps the old rule", reviewReason({ klass: "incomplete", confidence: 0.7 }), "class");
    is("needsReview agrees with reviewReason", needsReview(auto(0.2)) && !needsReview(auto(0)), true);
    is("no result is not flagged", needsReview(null), false);
  }

  // ------------------------------------------------- cutting the image around the dish
  {
    const W = 400, H = 300;
    const img = new ImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) img.data[(y * W + x) * 4] = (x + y) % 251; // a known pattern
    const cut = cutAroundPlate(img, { cx: 120, cy: 150, r: 50 }, 1.1);
    is("the cut is square", cut.data.width === cut.data.height ? cut.data.width : -1, 110);
    is("it sits where the plate is", `${cut.ox},${cut.oy}`, "65,95");
    const at = (d, w, x, y) => d.data[(y * w + x) * 4];
    is("the pixels are copied, not resampled", at(cut.data, 110, 7, 9), at(img, W, 7 + cut.ox, 9 + cut.oy));
    // A plate near the edge: the window is shifted inside the image, never padded.
    const edge = cutAroundPlate(img, { cx: 20, cy: 150, r: 50 }, 1.1);
    is("a plate near the edge is not padded", `${edge.ox},${edge.oy}`, "0,95");
    is("still square", edge.data.width, 110);
    // A plate that already fills the frame: nothing to gain.
    is("no cut when the dish already fills the frame", cutAroundPlate(img, { cx: 200, cy: 150, r: 140 }, 1.1), null);
  }

  // ------------------------------------------------- a plate set by hand is the plate that is used
  {
    const W = 300, H = 300;
    const gray = platePhoto(W, H, 120, 40);
    const found = analyzeGray(gray, W, H, models);
    close("the plate is found on a synthetic photo", found.plate.r, 120, 6);
    const mine = { cx: 150, cy: 150, r: 100 };
    const kept = analyzeGray(gray, W, H, models, () => {}, { plate: mine });
    close("a given plate is kept: radius", kept.plate.r, mine.r, 1.5);
    close("a given plate is kept: centre", Math.hypot(kept.plate.cx - mine.cx, kept.plate.cy - mine.cy), 0, 1.5);
    is("the doubt measure is always there", typeof found.doubt?.outsideP, "number");
    is("so is the ambiguous fraction", typeof found.doubt?.ambiguous, "number");
    is("the normalised crop is still square", R, 128);
  }

  const failed = results.filter((r) => !r.ok);
  console.table(results);
  console.log(failed.length ? `outline.js: ${failed.length} of ${results.length} tests FAILED` : `outline.js: all ${results.length} tests passed`);
  return { passed: results.length - failed.length, failed: failed.length, results };
}
