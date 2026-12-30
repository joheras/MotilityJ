// Plate thumbnails with the analysis drawn on top (plate circle + growth outline), so wrong results stand out
// at a glance in the experiment gallery and the phone results list. The SVG uses the stored image's pixel
// coordinates and "slice" scaling, matching the <img>'s object-fit: cover.
//
// It also holds the rule that marks a result for checking (needsReview / reviewReason), because the gallery,
// the experiment page and the review panel must all agree on it.
import { h, s } from "./dom.js";

export const REVIEW_CONFIDENCE = 0.8; // below this the complete/incomplete call is flagged

// Growth the segmenter saw outside the outline it kept (result.doubt.outsideP, see analysis/core.js).
// Calibrated on the 313 labelled test plates against the error of the growth diameter (js/analysis/quality.md):
// at 0.04 it marks 22 % of the plates and catches 57 % of those whose diameter is out by more than 2 mm;
// above 0.12 the outline is wrong often enough to say so more firmly.
export const REVIEW_OUTSIDE = 0.04;
export const REVIEW_OUTSIDE_BAD = 0.12;

/**
 * Why this result is worth a look, or null when it is not: "outline" (the segmentation saw growth the outline
 * leaves out), "class" (the complete/incomplete call is unsure). A result the user edited or confirmed is
 * never flagged. "outline" comes first: it is the one that moves the measured area.
 */
export function reviewReason(result) {
  if (!result || result.edited || result.checked) return null;
  if (result.klass === "incomplete" && result.doubt?.outsideP >= REVIEW_OUTSIDE) return "outline";
  if (result.confidence != null && result.confidence < REVIEW_CONFIDENCE) return "class";
  return null;
}

export const needsReview = (result) => reviewReason(result) !== null;

/** True when the outline is doubtful enough to say so firmly rather than as a hint. */
export const reviewIsBad = (result) => reviewReason(result) === "outline" && result.doubt.outsideP >= REVIEW_OUTSIDE_BAD;

export function overlayThumb(img, url, { className = "thumb-frame" } = {}) {
  const r = img.result;
  const W = img.width || 1, H = img.height || 1;
  const svg = r?.plate ? s("svg", { class: "thumb-overlay", viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: "xMidYMid slice", "aria-hidden": "true" },
    r.klass === "complete"
      ? s("circle", { class: "t-fill", cx: r.plate.cx, cy: r.plate.cy, r: r.plate.r })
      : r.contour?.length > 2 ? s("polygon", { class: "t-contour", points: r.contour.map((p) => p.join(",")).join(" ") }) : null,
    s("circle", { class: "t-plate", cx: r.plate.cx, cy: r.plate.cy, r: r.plate.r })) : null;
  return h("span", { class: className, style: { "--sw": `${Math.max(W, H) / 110}px` } },
    h("img", { src: url, alt: img.name, loading: "lazy" }), svg);
}
