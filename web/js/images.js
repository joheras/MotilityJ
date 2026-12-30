// Image import: decode (JPEG, PNG, WebP, … natively; TIFF with js/tiff.js; Bio-Rad .1sc with js/onesc.js), downscale to MAX_SIDE,
// thumbnail; and decoding stored images back to ImageData for the analysis.
import { readCaptureTime } from "./exif.js";
import { decodeOneSc, isOneScBytes } from "./onesc.js";
import { decodeTiff, isTiffBytes } from "./tiff.js";

export const MAX_SIDE = 2000;
const THUMB_SIDE = 256;
export const ACCEPT = "image/*,.tif,.tiff,.1sc";

function canvasOf(w, h) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

const toBlob = (canvas, type, quality) => new Promise((resolve, reject) =>
  canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Cannot encode the image"))), type, quality));

async function decode(file) {
  const head = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  if (isOneScBytes(head)) { // Bio-Rad Quantity One scan (Gel Doc): 16-bit, stretched to 8 bits
    const r = decodeOneSc(await file.arrayBuffer());
    const c = canvasOf(r.width, r.height);
    c.getContext("2d").putImageData(r.imageData, 0, 0);
    return { source: c, width: c.width, height: c.height, tiff: true,
      info: { format: "1sc", scanner: r.scanner, mmPerPx: r.mmPerPx, bits: r.bitsUsed }, capturedAt: r.capturedAt };
  }
  if (isTiffBytes(head)) {
    const data = await decodeTiff(await file.arrayBuffer());
    const c = canvasOf(data.width, data.height);
    c.getContext("2d").putImageData(data, 0, 0);
    return { source: c, width: c.width, height: c.height, tiff: true };
  }
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bmp, width: bmp.width, height: bmp.height, tiff: false };
  } catch {
    throw new Error("unsupported");
  }
}

function draw(source, w, h) {
  const c = canvasOf(w, h);
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, w, h);
  return c;
}

/** Returns the fields of an image record (without ids) for a picked/dropped/captured file. */
export async function importFile(file) {
  const { source, width, height, tiff, info = null, capturedAt: scanTime = null } = await decode(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  let blob;
  if (scale === 1 && !tiff && /^image\/(jpeg|png)$/.test(file.type)) blob = file.slice(0, file.size, file.type);
  else blob = await toBlob(draw(source, w, h), "image/jpeg", 0.92);
  const ts = Math.min(1, THUMB_SIDE / Math.max(w, h));
  const thumb = await toBlob(draw(source, Math.max(1, Math.round(width * ts * scale)), Math.max(1, Math.round(height * ts * scale))), "image/jpeg", 0.8);
  source.close?.();
  // Capture time for time series: EXIF of the original file, else its last-modified time.
  const capturedAt = scanTime ?? (await readCaptureTime(file)) ?? (file.lastModified || null);
  // source: where the image came from when it is not a plain photo (.1sc: scanner and its calibrated mm/px).
  return { blob, thumb, width: w, height: h, origWidth: width, origHeight: height, scale: w / width, capturedAt, ...(info ? { source: info } : {}) };
}

export async function blobToImageData(blob) {
  const bmp = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const c = draw(bmp, bmp.width, bmp.height);
  bmp.close?.();
  return c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height);
}

/**
 * Square cut of an ImageData around a plate circle, `margin` x r on each side, without resampling: the pixels
 * are copied, so the measurement is made on the original pixels. The window is kept inside the image (it is
 * shifted, never padded), so a plate near an edge gives a smaller square. Returns { data, ox, oy }: add ox/oy
 * to a coordinate of the cut to get back to the full image. null when the cut would be the whole image anyway.
 */
export function cutAroundPlate(img, plate, margin = 1.1) {
  const half = Math.round(margin * plate.r);
  let side = Math.min(2 * half, img.width, img.height);
  if (side >= 0.98 * Math.min(img.width, img.height)) return null; // already as tight as a square cut can be
  const ox = Math.max(0, Math.min(img.width - side, Math.round(plate.cx) - side / 2));
  const oy = Math.max(0, Math.min(img.height - side, Math.round(plate.cy) - side / 2));
  const out = new ImageData(side, side);
  for (let y = 0; y < side; y++) {
    const src = ((oy + y) * img.width + ox) * 4;
    out.data.set(img.data.subarray(src, src + side * 4), y * side * 4);
  }
  return { data: out, ox, oy };
}

export const isImageFile = (f) => f.type.startsWith("image/") || /\.(tiff?|jpe?g|png|webp|bmp|gif|1sc)$/i.test(f.name);
