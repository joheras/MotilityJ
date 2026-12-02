// 20 px line icons of the review page's editing modes (stroke = currentColor).
import { s } from "./dom.js";

const PATHS = {
  brush: ["M14.5 3.5l2 2-7.2 7.2-2-2z", "M7.3 10.7c-1.8 0-3 1.2-3 3 0 1.3-.6 2.2-1.8 2.8 3.6.9 6.8-.3 6.8-3.8"],
  erase: ["M11.5 3.8l4.7 4.7-7.7 7.7H5.2L3 14l8.5-10.2z", "M7 8.6l4.6 4.6", "M9 16.2h8"],
  push: ["M3 14c3.5 0 4-7 8-7", "M11 7c2.5 0 3 3.5 6 3.5", "M8.5 15.5l2.5-4 2.5 4", "M11 11.5V18"],
  wand: ["M3.5 16.5l8.5-8.5", "M12 8l1.5-1.5 1 1L13 9", "M15.5 2.5v2.5M15.5 8.5V11M12.8 5.2h-2.3M18.5 5.2h-2.3"],
  view: ["M10 2.5v15M2.5 10h15", "M7.8 4.7L10 2.5l2.2 2.2M7.8 15.3l2.2 2.2 2.2-2.2M4.7 7.8L2.5 10l2.2 2.2M15.3 7.8l2.2 2.2-2.2 2.2"],
  vertices: ["M4 13.5L7 4.5l9 3-2 8z"],
  draw: ["M13 3.5l3.5 3.5-9 9H4v-3.5z", "M11 5.5l3.5 3.5"],
  plate: ["M10 2.8a7.2 7.2 0 1 1 0 14.4a7.2 7.2 0 1 1 0-14.4"],
  sam: ["M10 2.5l1.6 4.4 4.4 1.6-4.4 1.6L10 14.5l-1.6-4.4L4 8.5l4.4-1.6z", "M15.5 13v4M13.5 15h4"],
};
const DOTS = { vertices: [[4, 13.5], [7, 4.5], [16, 7.5], [14, 15.5]] };

export function modeIcon(mode) {
  return s("svg", { class: "mode-icon", viewBox: "0 0 20 20", width: 20, height: 20, "aria-hidden": "true",
    fill: "none", stroke: "currentColor", "stroke-width": 1.6, "stroke-linecap": "round", "stroke-linejoin": "round",
    "stroke-dasharray": mode === "plate" ? "3 2.2" : null },
  ...(PATHS[mode] || []).map((d) => s("path", { d })),
  ...(DOTS[mode] || []).map(([cx, cy]) => s("circle", { cx, cy, r: 1.6, fill: "currentColor" })));
}
