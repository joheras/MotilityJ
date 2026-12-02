// English strings of the review page's editing tools (region-tools.js and the mode toolbar); merged into
// i18n.js's table (keys start with "region" or "mode_").
export const strings = {
  editCorrect: "Correct the outline", editOther: "Other tools",
  mode_brush: "Brush", mode_erase: "Erase", mode_push: "Push", mode_wand: "Wand",
  mode_brush_help: "Paint over growth that the outline misses: the painted area joins the outline when you lift the finger or the mouse. Alt or Shift erases instead. Change the size with the slider or [ and ]; zoom in for a finer brush. Two fingers (or the right mouse button) move the image.",
  mode_erase_help: "Paint over what is not growth to remove it from the outline. Alt or Shift paints instead. If the outline is cut in two, the largest part is kept. Change the size with the slider or [ and ].",
  mode_push_help: "Drag the edge of the outline like soft clay: start inside to push it out, outside to push it in. Only the part under the circle moves. Change the size with the slider or [ and ].",
  mode_wand_help: "Click (or tap) inside a region of uniform colour to add it to the outline; Alt or Shift+click removes it. The selection stays inside the plate. Moving the Tolerance slider right after a click redoes that selection.",
  regionBrushSize: "Brush size", regionSizePx: "{px} px on screen ≈ {img} px of the image",
  regionWandTolerance: "Tolerance", regionWandPreparing: "Preparing the magic wand…",
  regionWandEmpty: "Nothing selected there: try a higher tolerance.",
  regionKeptLargest: "The outline is one region: only its largest part was kept.",
  regionNothingToPush: "There is no outline to push yet: paint it with the Brush first.",
  regionWouldVanish: "That would remove the whole outline.",
  regionOutline: "Whole outline", regionBy: "by", regionAmount: "Amount in pixels",
  regionSmooth: "Smooth", regionSmoothHint: "Smooth the outline at the scale of the amount, keeping its area",
  regionGrow: "Grow", regionGrowHint: "Move the whole outline outwards by the amount",
  regionShrink: "Shrink", regionShrinkHint: "Move the whole outline inwards by the amount",
  regionFillGaps: "Fill gaps", regionFillGapsHint: "Close notches and gaps narrower than twice the amount (and any hole) without moving the rest of the outline",
  redo: "Redo",
};
