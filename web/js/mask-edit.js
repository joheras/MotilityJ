// Mask and polygon operations behind the review page's region tools (brush, erase, push, smooth, grow,
// shrink, fill gaps, magic wand). Pure functions, no DOM; tested by mask-edit.test.html.
//
// A contour is a polygon [[x, y], ...] in stored-image pixels. Mask edits rasterise it on a grid that
// covers the bounding box of what is edited (plus a margin), apply the edit, keep the largest component
// with its holes filled and trace it back to a polygon. Only the stretches of the outline whose cells
// changed are replaced by the trace; the rest keeps its vertices exactly (see splice), so strokes neither
// move nor densify the outline away from where they paint.
//
// Resolution: a grid cell is one image pixel when the box has at most BUDGET_PX pixels. Larger boxes
// (a growth that fills most of a 2000 px image has ~3.6 M) are scaled down to the budget, so a stroke end
// stays under ~30 ms on a desktop (~100 ms on a mid-range phone), unless the zoom needs finer cells: the
// review page asks for 1.5 cells per screen pixel (minScale), up to MAX_WORK_PX. The traced stretch is then
// quantised to 1/s image pixels (at most ~1.6 px with the budget, i.e. finer than the screen shows it).
import { polygonArea, simplify } from "./geometry.js";

export const MAX_WORK_PX = 4.2e6;
export const BUDGET_PX = 1.5e6;
export const SIMPLIFY_CELLS = 1; // tolerance of the traced outline, in grid cells

/** Bounding box [x0, y0, x1, y1] of points (image pixels), or null if there are none. */
export function bbox(pts) {
  if (!pts?.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}

/**
 * Work grid covering the union of boxes (null boxes are ignored) grown by pad, clipped to the W×H image.
 * Cell (i, j) is centred on image point (x0 + (i + 0.5) / s, y0 + (j + 0.5) / s).
 */
export function makeGrid(boxes, W, H, pad = 2, { budget = BUDGET_PX, minScale = 0, maxPx = MAX_WORK_PX } = {}) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes) {
    if (!b) continue;
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
  }
  if (!(x1 >= x0)) { x0 = 0; y0 = 0; x1 = W; y1 = H; }
  x0 = Math.max(0, Math.floor(x0 - pad)); y0 = Math.max(0, Math.floor(y0 - pad));
  x1 = Math.min(W, Math.ceil(x1 + pad)); y1 = Math.min(H, Math.ceil(y1 + pad));
  const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
  const a = bw * bh, s = Math.min(1, Math.sqrt(maxPx / a), Math.max(minScale, Math.sqrt(budget / a)));
  return { x0, y0, s, w: Math.max(1, Math.round(bw * s)), h: Math.max(1, Math.round(bh * s)) };
}

const gx = (g, x) => (x - g.x0) * g.s - 0.5; // image -> continuous grid coordinate (cell centres at integers)
const gy = (g, y) => (y - g.y0) * g.s - 0.5;

/** Sets to value the cells whose centre is inside the polygon (non-zero winding, so a self-crossing outline still fills). */
export function rasterize(g, pts, mask, value = 1) {
  const n = pts?.length || 0;
  if (n < 3) return mask;
  const { w, h } = g;
  const X = new Float64Array(n), Y = new Float64Array(n);
  for (let i = 0; i < n; i++) { X[i] = gx(g, pts[i][0]); Y[i] = gy(g, pts[i][1]); }
  // Crossings of every row j (cell centres at y = j) with every edge, bucketed per row.
  const rows = Array.from({ length: h }, () => []);
  for (let i = 0, k = n - 1; i < n; k = i++) {
    const ay = Y[k], by = Y[i];
    if (ay === by) continue;
    const dir = by > ay ? 1 : -1;
    const lo = Math.min(ay, by), hi = Math.max(ay, by);
    const j0 = Math.max(0, Math.ceil(lo)), j1 = Math.min(h - 1, Math.ceil(hi) - 1);
    for (let j = j0; j <= j1; j++) rows[j].push(X[k] + ((j - ay) * (X[i] - X[k])) / (by - ay), dir);
  }
  for (let j = 0; j < h; j++) {
    const r = rows[j];
    if (!r.length) continue;
    const idx = Array.from({ length: r.length / 2 }, (_, i) => i).sort((a, b) => r[2 * a] - r[2 * b]);
    let wind = 0, enter = 0;
    for (const q of idx) {
      const x = r[2 * q], was = wind;
      wind += r[2 * q + 1];
      if (was === 0 && wind !== 0) enter = x;
      else if (was !== 0 && wind === 0) {
        const i0 = Math.max(0, Math.ceil(enter)), i1 = Math.min(w - 1, Math.ceil(x) - 1);
        if (i1 >= i0) mask.fill(value, j * w + i0, j * w + i1 + 1);
      }
    }
  }
  return mask;
}

/** Sets to value the cells within r image pixels of the polyline pts (a round brush stroke). */
export function paintStroke(g, mask, pts, r, value = 1) {
  const { w, h, s } = g;
  const rg = r * s, r2 = rg * rg;
  const P = pts.map(([x, y]) => [gx(g, x), gy(g, y)]);
  if (P.length === 1) P.push(P[0]);
  for (let k = 1; k < P.length; k++) {
    const [ax, ay] = P[k - 1], [bx, by] = P[k];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const i0 = Math.max(0, Math.floor(Math.min(ax, bx) - rg)), i1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + rg));
    const j0 = Math.max(0, Math.floor(Math.min(ay, by) - rg)), j1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + rg));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const t = l2 ? Math.max(0, Math.min(1, ((i - ax) * dx + (j - ay) * dy) / l2)) : 0;
        const ex = i - ax - t * dx, ey = j - ay - t * dy;
        if (ex * ex + ey * ey <= r2) mask[j * w + i] = value;
      }
    }
  }
  return mask;
}

// Scratch buffers reused between edits (a 2000 × 2000 grid would otherwise allocate tens of MB per stroke).
const scratchBufs = {};
function scratch(name, Type, n) {
  let b = scratchBufs[name];
  if (!b || b.length < n) b = scratchBufs[name] = new Type(n);
  return b.subarray(0, n);
}

// Marks in vis the 4-connected cells from seed where mask[p] === v; returns how many.
function flood(mask, w, h, seed, v, vis, stack) {
  const N = w * h;
  let sp = 0, a = 1;
  vis[seed] = 1; stack[sp++] = seed;
  while (sp) {
    const p = stack[--sp], x = p % w;
    if (x > 0 && mask[p - 1] === v && !vis[p - 1]) { vis[p - 1] = 1; stack[sp++] = p - 1; a++; }
    if (x < w - 1 && mask[p + 1] === v && !vis[p + 1]) { vis[p + 1] = 1; stack[sp++] = p + 1; a++; }
    if (p >= w && mask[p - w] === v && !vis[p - w]) { vis[p - w] = 1; stack[sp++] = p - w; a++; }
    if (p < N - w && mask[p + w] === v && !vis[p + w]) { vis[p + w] = 1; stack[sp++] = p + w; a++; }
  }
  return a;
}

/** Keeps the largest 4-connected component of mask (in place); returns its number of cells. */
export function keepLargest(mask, w, h) {
  const N = w * h, vis = scratch("vis", Uint8Array, N).fill(0), stack = scratch("stack", Int32Array, N);
  let n = 0, best = -1, bestA = 0;
  for (let i = 0; i < N; i++) {
    if (mask[i] !== 1 || vis[i]) continue;
    n++;
    const a = flood(mask, w, h, i, 1, vis, stack);
    if (a > bestA) { bestA = a; best = i; }
  }
  if (n > 1) {
    vis.fill(0);
    flood(mask, w, h, best, 1, vis, stack);
    mask.set(vis);
  }
  return bestA;
}

/** Fills the holes of mask in place: background cells not 4-connected to the grid border. */
export function fillHoles(mask, w, h) {
  const N = w * h, out = scratch("vis", Uint8Array, N).fill(0), stack = scratch("stack", Int32Array, N);
  const border = (p) => { if (!mask[p] && !out[p]) flood(mask, w, h, p, 0, out, stack); };
  for (let x = 0; x < w; x++) { border(x); border((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { border(y * w); border(y * w + w - 1); }
  for (let i = 0; i < N; i++) mask[i] = out[i] ? 0 : 1;
  return mask;
}

/**
 * Outer boundary of the component that contains the first foreground cell, by crack following (as
 * analysis/core.js traceContour), returned as the pixel-corner polygon in grid coordinates: its area is
 * exactly the number of cells of a hole-free component.
 */
export function traceCorners(m, w, h) {
  let start = -1;
  for (let i = 0; i < w * h; i++) if (m[i]) { start = i; break; }
  if (start < 0) return [];
  const inside = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  const sx = start % w, sy = (start - sx) / w;
  let x = sx, y = sy, dx = 1, dy = 0;
  const pts = [[sx - 0.5, sy - 0.5]];
  for (let guard = 0; guard < 4 * w * h + 8; guard++) {
    x += dx; y += dy;
    let ar, al; // cell ahead-right / ahead-left of the corner (x, y)
    if (dx === 1) { ar = inside(x, y); al = inside(x, y - 1); }
    else if (dx === -1) { ar = inside(x - 1, y - 1); al = inside(x - 1, y); }
    else if (dy === 1) { ar = inside(x - 1, y); al = inside(x, y); }
    else { ar = inside(x, y - 1); al = inside(x - 1, y - 1); }
    const odx = dx, ody = dy;
    if (!ar) [dx, dy] = [-dy, dx];        // turn right
    else if (al) [dx, dy] = [dy, -dx];    // turn left
    if (x === sx && y === sy) break;
    if (dx !== odx || dy !== ody) pts.push([x - 0.5, y - 0.5]);
  }
  return pts;
}

/** Ramer–Douglas–Peucker simplification of a closed polygon. */
export function simplifyClosed(pts, eps) {
  const n = pts.length;
  if (n < 4) return pts.slice();
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > fd) { fd = d; far = i; }
  }
  const a = simplify(pts.slice(0, far + 1), eps), b = simplify([...pts.slice(far), pts[0]], eps);
  return [...a, ...b.slice(1, -1)];
}

/**
 * Largest component of mask, holes filled, traced back to a simplified polygon in image pixels.
 * With prev (the outline before the edit) and before (its rasterised mask), the parts of prev whose cells
 * did not change are kept vertex for vertex and only the edited stretches are traced: repeated strokes
 * neither move nor densify the rest of the outline.
 * Returns { contour, cells, kept } where kept is the fraction of foreground cells of the input that
 * survived (less than 1 when other components were dropped).
 */
export function maskToContour(g, mask, prev = null, before = null) {
  const { w, h, s } = g;
  let fg = 0;
  for (let i = 0; i < mask.length; i++) fg += mask[i];
  if (!fg) return { contour: [], cells: 0, kept: 1 };
  const cells = keepLargest(mask, w, h);
  fillHoles(mask, w, h);
  const traced = traceCorners(mask, w, h).map(([x, y]) => [g.x0 + (x + 0.5) / s, g.y0 + (y + 0.5) / s]);
  // The tolerance removes the one-cell steps of the pixel outline (a traced stretch may move by up to a
  // cell when it is traced again, so edits keep the untouched stretches of prev instead, see splice).
  let contour = simplifyClosed(traced, SIMPLIFY_CELLS / s);
  if (prev?.length >= 3 && before) contour = splice(g, prev, contour, changedZone(before, mask, w, h, 2));
  else { // the chords of the simplified outline join the outer corners of the steps: restore the cells' area
    let filled = 0;
    for (let i = 0; i < mask.length; i++) filled += mask[i];
    const per = perimeter(contour);
    if (contour.length >= 3 && per > 0) contour = offsetAlongNormals(contour, (filled / (s * s) - Math.abs(signedArea(contour)) / 2) / per);
  }
  contour = contour.map(([x, y]) => [round2(x), round2(y)]);
  return { contour: contour.length >= 3 ? contour : [], cells, kept: cells / fg };
}
const round2 = (v) => Math.round(v * 100) / 100;

/** Cells that differ between masks a and b, grown by r cells. */
function changedZone(a, b, w, h, r) {
  const z = new Uint8Array(w * h);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const x = i % w, y = (i - x) / w;
    for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++) z.fill(1, yy * w + Math.max(0, x - r), yy * w + Math.min(w - 1, x + r) + 1);
  }
  return z;
}

const signedArea = (pts) => {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return a;
};

// Nearest point of the closed polygon P to q: { k (edge P[k] -> P[k+1]), t, d }.
function project(P, q) {
  let best = { k: 0, t: 0, d: Infinity };
  for (let k = 0; k < P.length; k++) {
    const a = P[k], b = P[(k + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2)) : 0;
    const d = Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy);
    if (d < best.d) best = { k, t, d };
  }
  return best;
}

const pathLength = (pts) => pts.reduce((L, p, i) => (i ? L + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);

// New outline N where each stretch outside the changed zone is replaced by the matching stretch of the old outline O.
function splice(g, O, N, zone) {
  const inZone = ([x, y]) => {
    const i = Math.round((x - g.x0) * g.s - 0.5), j = Math.round((y - g.y0) * g.s - 0.5);
    return i < 0 || j < 0 || i >= g.w || j >= g.h || zone[j * g.w + i] === 1;
  };
  const n = N.length, flag = N.map(inZone);
  const first = flag.indexOf(true);
  if (first < 0) { // nothing changed along the new outline
    const a = Math.abs(signedArea(O)), b = Math.abs(signedArea(N));
    return Math.abs(a - b) <= 0.02 * b + 4 ? O.map((p) => p.slice()) : N;
  }
  if (!flag.includes(false)) return N;
  const P = Math.sign(signedArea(O)) === Math.sign(signedArea(N)) ? O : [...O].reverse();
  const tol = 1.5 / g.s + 0.5;
  const out = [];
  let i = first;
  do {
    if (flag[i]) { out.push(N[i]); i = (i + 1) % n; continue; }
    const run = [];
    while (!flag[i]) { run.push(N[i]); i = (i + 1) % n; }
    const a = project(P, run[0]), b = project(P, run[run.length - 1]);
    let section = null;
    if (a.d <= tol && b.d <= tol) {
      section = [run[0]];
      if (a.k !== b.k || a.t > b.t) for (let k = (a.k + 1) % P.length, guard = 0; guard < P.length; k = (k + 1) % P.length, guard++) {
        section.push(P[k]);
        if (k === b.k) break;
      }
      if (run.length > 1) section.push(run[run.length - 1]);
      // The traced run is a staircase, up to √2 times longer than the outline it follows; a section much
      // longer or shorter than that went the wrong way round the old outline, so the trace is kept.
      const L1 = pathLength(section), L2 = pathLength(run);
      if (L1 > 1.1 * L2 + 4 / g.s || L1 < 0.6 * L2 - 4 / g.s) section = null;
    }
    out.push(...(section || run));
  } while (i !== first);
  return dropClose(out, 1e-6);
}

/** Contour after painting a stroke (pts, radius r, image px): add = true paints growth, false erases it. */
export function strokeEdit(contour, stroke, r, add, W, H, gridOpts) {
  const sb = bbox(stroke);
  const g = makeGrid([add ? [sb[0] - r, sb[1] - r, sb[2] + r, sb[3] + r] : null, bbox(contour)], W, H, 2, gridOpts);
  const mask = rasterize(g, contour, new Uint8Array(g.w * g.h)), before = mask.slice();
  paintStroke(g, mask, stroke, r, add ? 1 : 0);
  return { ...maskToContour(g, mask, contour, before), grid: g };
}

/** Union (add) or difference (!add) of contour with another polygon. */
export function polygonEdit(contour, other, add, W, H, gridOpts) {
  const g = makeGrid([bbox(contour), add ? bbox(other) : null], W, H, 2, gridOpts);
  const mask = rasterize(g, contour, new Uint8Array(g.w * g.h)), before = mask.slice();
  rasterize(g, other, mask, add ? 1 : 0);
  return maskToContour(g, mask, contour, before);
}

// ------------------------------------------------------------------ morphology

// Squared Euclidean distance transform, 1-D pass (Felzenszwalb & Huttenlocher) on f of length n.
function edt1(f, n, d, v, z) {
  let k = 0;
  v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
  for (let q = 1; q < n; q++) {
    if (f[q] === Infinity) continue;
    if (f[v[k]] === Infinity) { v[k] = q; continue; }
    let sv;
    for (;;) {
      sv = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      if (sv <= z[k] && k > 0) k--; else break;
    }
    if (sv <= z[k]) { v[k] = q; z[k + 1] = Infinity; continue; } // k === 0
    k++; v[k] = q; z[k] = sv; z[k + 1] = Infinity;
  }
  for (let q = 0, kk = 0; q < n; q++) {
    while (z[kk + 1] < q) kk++;
    d[q] = f[v[kk]] === Infinity ? Infinity : (q - v[kk]) ** 2 + f[v[kk]];
  }
}

/** Squared distance (in cells) of every cell to the nearest cell where src[i] === target. */
export function distance2(src, w, h, target) {
  const N = w * h, D = new Float64Array(N), n = Math.max(w, h);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  for (let i = 0; i < N; i++) D[i] = src[i] === target ? 0 : Infinity;
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = D[y * w + x];
    edt1(f, h, d, v, z);
    for (let y = 0; y < h; y++) D[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) f[x] = D[y * w + x];
    edt1(f, w, d, v, z);
    for (let x = 0; x < w; x++) D[y * w + x] = d[x];
  }
  return D;
}

/** Dilates (r > 0) or erodes (r < 0) mask in place by a disc of |r| cells. */
export function morph(mask, w, h, r) {
  if (!r) return mask;
  const rr = r * r;
  if (r > 0) {
    const D = distance2(mask, w, h, 1);
    for (let i = 0; i < mask.length; i++) mask[i] = D[i] <= rr ? 1 : 0;
  } else {
    const D = distance2(mask, w, h, 0);
    for (let i = 0; i < mask.length; i++) mask[i] = D[i] > rr ? 1 : 0;
  }
  return mask;
}

/**
 * Grows (px > 0) or shrinks (px < 0) the contour by |px| image pixels; close = true dilates then erodes
 * (morphological closing), which fills gaps and inlets narrower than 2·px without moving the rest.
 */
export function offsetContour(contour, px, W, H, { close = false, ...gridOpts } = {}) {
  const pad = Math.abs(px) + 3;
  const g = makeGrid([bbox(contour)], W, H, pad, { budget: MAX_WORK_PX, ...gridOpts }); // one click: full resolution
  const mask = rasterize(g, contour, new Uint8Array(g.w * g.h));
  const r = Math.abs(px) * g.s;
  if (close) { morph(mask, g.w, g.h, r); morph(mask, g.w, g.h, -r); }
  else morph(mask, g.w, g.h, px > 0 ? r : -r);
  return maskToContour(g, mask).contour;
}

// -------------------------------------------------------------- polygon tools

export function perimeter(pts) {
  let p = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) p += Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
  return p;
}

/** Points every `step` image pixels along the closed polygon. */
export function resampleClosed(pts, step) {
  const n = pts.length;
  if (n < 3) return pts.slice();
  const P = perimeter(pts), m = Math.max(3, Math.round(P / step)), ds = P / m;
  const out = [];
  let i = 0, acc = 0; // acc: arc length at pts[i]
  let segLen = Math.hypot(pts[1 % n][0] - pts[0][0], pts[1 % n][1] - pts[0][1]);
  for (let k = 0; k < m; k++) {
    const target = k * ds;
    while (acc + segLen < target && i < n - 1) {
      acc += segLen; i++;
      const a = pts[i], b = pts[(i + 1) % n];
      segLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const a = pts[i], b = pts[(i + 1) % n], t = segLen ? (target - acc) / segLen : 0;
    out.push([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])]);
  }
  return out;
}

/** Moves every point by its outward normal times d (d > 0 grows a polygon of either orientation). */
function offsetAlongNormals(pts, d) {
  const n = pts.length;
  let sa = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) sa += (pts[j][0] - pts[i][0]) * (pts[j][1] + pts[i][1]);
  const sign = sa > 0 ? 1 : -1; // y-down image coordinates
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1;
    return [p[0] + (sign * d * ty) / l, p[1] - (sign * d * tx) / l];
  });
}

/**
 * Gaussian smoothing of a closed polygon with a scale of sigma image pixels. The result is offset along
 * its normals to keep the original area (plain Gaussian smoothing shrinks every convex outline).
 */
export function smoothContour(pts, sigma) {
  if (pts.length < 3 || !(sigma > 0)) return pts.slice();
  const step = Math.min(4, Math.max(0.5, sigma / 4));
  const q = resampleClosed(pts, step), n = q.length;
  const sg = sigma / step, half = Math.min(Math.floor(n / 2) - 1, Math.ceil(3 * sg));
  const k = Array.from({ length: 2 * half + 1 }, (_, i) => Math.exp(-((i - half) ** 2) / (2 * sg * sg)));
  const ks = k.reduce((a, b) => a + b, 0);
  let out = q.map((_, i) => {
    let x = 0, y = 0;
    for (let j = -half; j <= half; j++) { const p = q[(i + j + n) % n]; x += p[0] * k[j + half]; y += p[1] * k[j + half]; }
    return [x / ks, y / ks];
  });
  const a0 = polygonArea(pts), a1 = polygonArea(out), per = perimeter(out);
  if (per > 0) out = offsetAlongNormals(out, (a0 - a1) / per);
  return simplifyClosed(out, 0.25).map(([x, y]) => [round2(x), round2(y)]);
}

/** Inserts points so that no edge within `near` image px of `center` is longer than maxStep. */
export function densifyNear(pts, center, near, maxStep) {
  const out = [], n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    out.push(a);
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l <= maxStep) continue;
    // distance from the centre to the segment
    const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((center[0] - a[0]) * dx + (center[1] - a[1]) * dy) / (l * l)));
    if (Math.hypot(center[0] - a[0] - t * dx, center[1] - a[1] - t * dy) > near) continue;
    const m = Math.ceil(l / maxStep);
    for (let k = 1; k < m; k++) out.push([a[0] + (dx * k) / m, a[1] + (dy * k) / m]);
  }
  return out;
}

/** Removes points closer than minStep to the previous kept point. */
export function dropClose(pts, minStep) {
  const out = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= minStep) out.push(p);
  }
  while (out.length > 3 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minStep) out.pop();
  return out;
}

/**
 * One step of the push tool: the points within r of center move by delta with a smooth falloff
 * (1 − (d/r)²)²; edges near the brush are kept between r/10 and r/4 long.
 */
export function pushContour(pts, center, delta, r) {
  const maxStep = Math.max(1, r / 4);
  const dense = densifyNear(pts, center, r + maxStep, maxStep);
  const moved = dense.map((p) => {
    const d2 = ((p[0] - center[0]) ** 2 + (p[1] - center[1]) ** 2) / (r * r);
    if (d2 >= 1) return p;
    const f = (1 - d2) ** 2;
    return [p[0] + delta[0] * f, p[1] + delta[1] * f];
  });
  return dropClose(moved, Math.max(0.5, r / 10));
}

/** True if two non-adjacent edges of the closed polygon cross. */
export function selfIntersects(pts) {
  const n = pts.length;
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const bb = pts.map((a, i) => { const b = pts[(i + 1) % n]; return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; });
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n], A = bb[i];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const B = bb[j];
      if (A[2] < B[0] || B[2] < A[0] || A[3] < B[1] || B[3] < A[1]) continue;
      const c = pts[j], d = pts[(j + 1) % n];
      const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
      if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
    }
  }
  return false;
}

/** A self-crossing outline (e.g. after pushing an edge through another) becomes its filled largest region. */
export function cleanContour(pts, W, H) {
  if (!selfIntersects(pts)) return pts;
  const g = makeGrid([bbox(pts)], W, H, 2, { budget: MAX_WORK_PX });
  return maskToContour(g, rasterize(g, pts, new Uint8Array(g.w * g.h))).contour;
}

// ------------------------------------------------------------------ magic wand

/**
 * Region grown from seed (grid cell [x, y]) over 4-connected cells whose gray level differs from the
 * seed's 5×5 mean by at most tol, limited to cells where allowed[i] (or everywhere if allowed is null).
 */
export function magicWand(gray, w, h, seed, tol, allowed = null) {
  const N = w * h, out = new Uint8Array(N);
  const sx = Math.round(seed[0]), sy = Math.round(seed[1]);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h) return out;
  let ref = 0, cnt = 0;
  for (let y = Math.max(0, sy - 2); y <= Math.min(h - 1, sy + 2); y++) {
    for (let x = Math.max(0, sx - 2); x <= Math.min(w - 1, sx + 2); x++) { ref += gray[y * w + x]; cnt++; }
  }
  ref /= cnt;
  const ok = (p) => !out[p] && (!allowed || allowed[p]) && Math.abs(gray[p] - ref) <= tol;
  const stack = new Int32Array(N);
  let sp = 0;
  const s0 = sy * w + sx;
  if (allowed && !allowed[s0]) return out;
  out[s0] = 1; stack[sp++] = s0;
  while (sp) {
    const p = stack[--sp], x = p % w;
    if (x > 0 && ok(p - 1)) { out[p - 1] = 1; stack[sp++] = p - 1; }
    if (x < w - 1 && ok(p + 1)) { out[p + 1] = 1; stack[sp++] = p + 1; }
    if (p >= w && ok(p - w)) { out[p - w] = 1; stack[sp++] = p - w; }
    if (p < N - w && ok(p + w)) { out[p + w] = 1; stack[sp++] = p + w; }
  }
  return out;
}

/** 3×3 box blur of a gray image (reduces pixel noise before the magic wand). */
export function boxBlur3(src, w, h) {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j++) {
        for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i++) { s += src[j * w + i]; c++; }
      }
      out[y * w + x] = s / c;
    }
  }
  return out;
}
