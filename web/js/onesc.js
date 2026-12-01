// Reader for Bio-Rad Quantity One ".1sc" scan files (Gel Doc / ChemiDoc imagers), dependency-free.
//
// Layout (Intel byte order), as found in Quantity One 4.6 files:
//   0      "\xAF\xAFStable File Version 2.0 …Intel Format …Bio-Rad Scan File - ID …"  (160-byte text header)
//   160    directory: 20-byte records { u16 type, u16 count, u32 0, u32 offset, u32 length, u32 link }, ended by
//          a record of type 0. Type 130 holds the pixels: width × height samples of 1 or 2 bytes, rows stored
//          bottom-up (the image is flipped vertically compared with what Quantity One shows).
//   The size and the physical area are written in the audit trail text ("Number Of Pixels: (1360 x 1024)",
//   "Image Area: (136.0 mm x 102.4 mm)") together with the scanner name and the scan date.
// The samples (12–16 bit) are stretched to 8 bits between the 0.5th and 99.5th percentiles of the non-zero
// pixels, which keeps the agar, the plate rim and the growth visible whatever the exposure.

const MAGIC = "Stable File Version";
const PIXELS = 130;

const ascii = (bytes, start = 0, end = bytes.length) => {
  let s = "";
  for (let i = start; i < end; i++) { const c = bytes[i]; s += c >= 32 && c < 127 ? String.fromCharCode(c) : "\n"; }
  return s;
};

/** Whether the first bytes are those of a .1sc file. */
export const isOneScBytes = (bytes) => bytes.length >= 21 && bytes[0] === 0xaf && bytes[1] === 0xaf && ascii(bytes, 2, 21) === MAGIC;

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

/** Parses the file. -> { imageData, width, height, bitsUsed, mmPerPx|null, scanner|null, capturedAt|null } */
export function decodeOneSc(buffer) {
  const bytes = new Uint8Array(buffer);
  if (!isOneScBytes(bytes)) throw new Error("Not a Bio-Rad .1sc file");
  if (!ascii(bytes, 0, 160).includes("Intel Format")) throw new Error("Only Intel byte order .1sc files are supported");
  const view = new DataView(buffer);

  let pix = null;
  for (let o = 160; o + 20 <= Math.min(bytes.length, 160 + 20 * 256); o += 20) {
    const type = view.getUint16(o, true);
    if (type === 0) break;
    if (type === PIXELS) pix = { offset: view.getUint32(o + 8, true), length: view.getUint32(o + 12, true) };
  }
  if (!pix || pix.offset + pix.length > bytes.length) throw new Error("No image data in this .1sc file");

  const text = ascii(bytes, 0, pix.offset);
  let width = null, height = null;
  const px = /Number Of Pixels:\s*\((\d+)\s*x\s*(\d+)\)/.exec(text);
  if (px) { width = +px[1]; height = +px[2]; }
  let bpp = width && height ? pix.length / (width * height) : null;
  if (!(bpp === 1 || bpp === 2)) { // no audit trail: assume 16-bit with a 4:3 or square frame
    bpp = 2;
    const n = pix.length / 2;
    width = height = null;
    for (const ratio of [4 / 3, 1, 3 / 2, 5 / 4]) {
      const hh = Math.round(Math.sqrt(n / ratio)), ww = n / hh;
      if (Number.isInteger(ww)) { width = ww; height = hh; break; }
    }
    if (!width) throw new Error("Unknown image size in this .1sc file");
  }

  const n = width * height;
  const samples = bpp === 2 ? new Uint16Array(n) : new Uint8Array(n);
  for (let i = 0; i < n; i++) samples[i] = bpp === 2 ? view.getUint16(pix.offset + 2 * i, true) : bytes[pix.offset + i];

  // Contrast stretch between robust percentiles of the non-zero pixels (zero = unexposed border).
  const max = bpp === 2 ? 65535 : 255;
  const hist = new Uint32Array(max + 1);
  let count = 0, top = 0;
  for (let i = 0; i < n; i++) { const v = samples[i]; if (v) { hist[v]++; count++; if (v > top) top = v; } }
  const pct = (q) => { let acc = 0; const target = q * count; for (let v = 1; v <= max; v++) { acc += hist[v]; if (acc >= target) return v; } return max; };
  const lo = count ? pct(0.005) : 0, hi = count ? Math.max(lo + 1, pct(0.995)) : max;

  const imageData = new ImageData(width, height);
  const out = imageData.data;
  for (let y = 0; y < height; y++) {
    const src = (height - 1 - y) * width; // bottom-up rows
    for (let x = 0; x < width; x++) {
      const v = Math.max(0, Math.min(255, Math.round(((samples[src + x] - lo) / (hi - lo)) * 255)));
      const k = (y * width + x) * 4;
      out[k] = out[k + 1] = out[k + 2] = v;
      out[k + 3] = 255;
    }
  }

  const area = /Image Area:\s*\(([\d.]+)\s*mm\s*x\s*([\d.]+)\s*mm\)/.exec(text);
  const mmPerPx = area ? +area[1] / width : null;
  const scanner = /Scanner Name:\s*([^\n]+?)\s*(?:\n|$)/.exec(text)?.[1] ?? null;
  const date = /(\d{2})-([A-Z][a-z]{2})-(\d{4}) (\d{2}):(\d{2})/.exec(text);
  const capturedAt = date && date[2] in MONTHS ? new Date(+date[3], MONTHS[date[2]], +date[1], +date[4], +date[5]).getTime() : null;
  return { imageData, width, height, bitsUsed: Math.ceil(Math.log2(top + 1)) || 8, mmPerPx, scanner, capturedAt };
}
