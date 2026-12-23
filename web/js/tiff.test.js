// Unit tests of tiff.js: 8- and 16-bit grey and RGB, and above all that 12- or 14-bit data stored in 16-bit
// words comes out visible instead of nearly black. Run them on js/tiff.test.html, or from the console of the
// app: (await import("./js/tiff.test.js")).runTests()
import { decodeTiff, isTiffBytes } from "./tiff.js";

// Node has no ImageData; the decoder only needs width, height and a zeroed RGBA buffer.
globalThis.ImageData ??= class {
  constructor(w, h) { this.width = w; this.height = h; this.data = new Uint8ClampedArray(w * h * 4); }
};

const TAGS = { width: 256, height: 257, bits: 258, compression: 259, photometric: 262, stripOffsets: 273,
  samples: 277, rowsPerStrip: 278, stripByteCounts: 279, planar: 284 };

/** Little-endian uncompressed TIFF of one strip. values: per pixel, `spp` samples each. */
function makeTiff(width, height, bits, spp, photometric, values) {
  const bpp = spp * (bits / 8);
  const data = bits === 8 ? new Uint8Array(values) : Uint16Array.from(values);
  const pixels = new Uint8Array(data.buffer.slice(0));
  const entries = [
    [TAGS.width, 3, 1, width], [TAGS.height, 3, 1, height], [TAGS.bits, 3, 1, bits],
    [TAGS.compression, 3, 1, 1], [TAGS.photometric, 3, 1, photometric], [TAGS.samples, 3, 1, spp],
    [TAGS.rowsPerStrip, 3, 1, height], [TAGS.planar, 3, 1, 1],
    [TAGS.stripByteCounts, 4, 1, width * height * bpp], [TAGS.stripOffsets, 4, 1, 0], // offset patched below
  ].sort((a, b) => a[0] - b[0]);
  const ifdAt = 8, size = ifdAt + 2 + entries.length * 12 + 4;
  const out = new Uint8Array(size + pixels.length);
  const view = new DataView(out.buffer);
  out[0] = out[1] = 0x49; view.setUint16(2, 42, true); view.setUint32(4, ifdAt, true);
  view.setUint16(ifdAt, entries.length, true);
  entries.forEach(([tag, type, count, value], i) => {
    const e = ifdAt + 2 + i * 12;
    view.setUint16(e, tag, true); view.setUint16(e + 2, type, true); view.setUint32(e + 4, count, true);
    if (type === 3) view.setUint16(e + 8, tag === TAGS.stripOffsets ? size : value, true);
    else view.setUint32(e + 8, tag === TAGS.stripOffsets ? size : value, true);
  });
  out.set(pixels, size);
  return out.buffer;
}

const greyOf = (img, i) => img.data[i * 4];

export async function runTests() {
  const results = [];
  const eq = (name, got, want) => results.push({ name, ok: JSON.stringify(got) === JSON.stringify(want), got: JSON.stringify(got), want: JSON.stringify(want) });
  const ok = (name, got, detail = "") => results.push({ name, ok: !!got, got: detail || String(got), want: "true" });

  const bytes = new Uint8Array(makeTiff(2, 1, 8, 1, 1, [0, 255]));
  ok("a TIFF is recognised", isTiffBytes(bytes));
  ok("other bytes are not", !isTiffBytes(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0)));

  // 8-bit grey passes through unchanged.
  {
    const img = await decodeTiff(makeTiff(4, 1, 8, 1, 1, [0, 85, 170, 255]));
    eq("8-bit grey", [0, 1, 2, 3].map((i) => greyOf(img, i)), [0, 85, 170, 255]);
    eq("8-bit grey is opaque", img.data[3], 255);
  }

  // 12-bit data in 16-bit words: taking the high byte alone would give 0, 1, 2, 3 (a black image).
  {
    const vals = [0, 1365, 2730, 4095]; // 0 .. 2^12 - 1
    const img = await decodeTiff(makeTiff(4, 1, 16, 1, 1, vals));
    const g = [0, 1, 2, 3].map((i) => greyOf(img, i));
    ok("12-bit data fills the grey range", g[3] - g[0] > 200, g.join(","));
    ok("12-bit data keeps its order", g[0] < g[1] && g[1] < g[2] && g[2] < g[3], g.join(","));
    ok("the high byte alone would be nearly black", Math.max(...vals.map((v) => v >> 8)) === 15);
  }

  // 14-bit data, same thing.
  {
    const img = await decodeTiff(makeTiff(4, 1, 16, 1, 1, [100, 5000, 10000, 16383]));
    const g = [0, 1, 2, 3].map((i) => greyOf(img, i));
    ok("14-bit data fills the grey range", g[3] - g[0] > 200, g.join(","));
  }

  // True 16-bit data is still read correctly.
  {
    const img = await decodeTiff(makeTiff(4, 1, 16, 1, 1, [0, 21845, 43690, 65535]));
    const g = [0, 1, 2, 3].map((i) => greyOf(img, i));
    ok("16-bit data spans the range", g[0] < 10 && g[3] > 245, g.join(","));
  }

  // A flat image must not be amplified into noise.
  {
    const img = await decodeTiff(makeTiff(4, 1, 16, 1, 1, [2000, 2000, 2000, 2000]));
    const g = [0, 1, 2, 3].map((i) => greyOf(img, i));
    ok("a flat image stays flat", new Set(g).size === 1, g.join(","));
    ok("a flat image is not turned black", g[0] > 100, g.join(","));
  }

  // 16-bit RGB.
  {
    const img = await decodeTiff(makeTiff(2, 1, 16, 3, 2, [4095, 0, 0, 0, 0, 4095]));
    eq("16-bit RGB: red then blue", [img.data[0] > 200, img.data[1] < 50, img.data[6] > 200], [true, true, true]);
  }

  // Inverted grey (photometric 0: white is 0).
  {
    const img = await decodeTiff(makeTiff(2, 1, 16, 1, 0, [0, 4095]));
    ok("white-is-zero grey is inverted", greyOf(img, 0) > greyOf(img, 1), `${greyOf(img, 0)},${greyOf(img, 1)}`);
  }

  return { passed: results.filter((x) => x.ok).length, failed: results.filter((x) => !x.ok).length, results };
}
