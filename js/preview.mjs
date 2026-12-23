// The picture of a link's preview card, og:image (page.lua, meta_tags):
// the top of the PDF's first page, 1200 × 630 px, which Open Graph's apps
// show at 1.91:1. Run by page.lua; see CONTRIBUTING.md, "The link-preview
// picture".
//   node preview.mjs document.pdf tex8web-preview.png
// Writes nothing when pdftoppm is not on the path: TeX Live has no PDF
// renderer, and tex8web's image has Poppler's.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const [pdf, png] = process.argv.slice(2);
const width = 1200, height = 630, fade = 60;

// the first page as RGB pixels, from pdftoppm's PPM
function render(options) {
  const result = spawnSync('pdftoppm', ['-f', '1', '-l', '1', '-singlefile', ...options, pdf], { maxBuffer: 1 << 30 });
  if (result.error?.code === 'ENOENT') process.exit(0);
  if (result.status !== 0) throw new Error(`pdftoppm failed: ${result.stderr}`);
  const ppm = result.stdout.toString('latin1', 0, 32).match(/^P6\s(\d+)\s(\d+)\s255\s/);
  return { w: +ppm[1], h: +ppm[2], pixels: result.stdout.subarray(ppm[0].length) };
}

// The page's color: the most common color of its outer 2% on each side,
// which is not white on a \pagecolor page. It is the page's color only
// when it covers 90% of that margin; a picture or a gradient behind the
// page has no one color.
const page = render(['-scale-to', String(width)]);
const at = (x, y) => (y * page.w + x) * 3;
const rgb = i => page.pixels[i] << 16 | page.pixels[i + 1] << 8 | page.pixels[i + 2];
const band = Math.max(1, Math.round(page.w * 0.02));
const counts = new Map();
let total = 0;
for (let y = 0; y < page.h; y++) {
  for (let x = 0; x < page.w; x++) {
    if (x >= band && x < page.w - band && y >= band && y < page.h - band) x = page.w - band;
    const color = rgb(at(x, y));
    counts.set(color, (counts.get(color) ?? 0) + 1);
    total++;
  }
}
const [color, count] = [...counts].reduce((a, b) => b[1] > a[1] ? b : a);
const background = [color >> 16, color >> 8 & 255, color & 255];
const uniform = count >= total * 0.9;

// The ink: the pixels inside that margin that differ from the page's
// color. (A \pagecolor fill may leave the page's last column white.)
let left = page.w, right = -1, top = page.h;
for (let y = band; y < page.h - band; y++) {
  for (let x = band; x < page.w - band; x++) {
    const i = at(x, y), p = page.pixels;
    if (Math.abs(p[i] - background[0]) > 24 || Math.abs(p[i + 1] - background[1]) > 24 || Math.abs(p[i + 2] - background[2]) > 24) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
    }
  }
}
if (right < 0) [left, right, top] = [0, page.w - 1, 0];

// The frame: the ink's width and 6% of it on each side, from 6% of it
// above the first ink, at 1.91:1, kept on the page when it can be
const ink = right - left + 1;
const frame = Math.min(ink * 1.12, page.w);
const x = Math.min(Math.max(left + ink / 2 - frame / 2, 0), page.w - frame);
let y = Math.max(top - ink * 0.06, 0);
if (y + frame * height / width > page.h) y = Math.max(page.h - frame * height / width, 0);

// the frame rendered again at its size, on the page's color where the
// frame is taller than the page
const scale = Math.round(page.w * width / frame);
const cut = render(['-scale-to-x', String(scale), '-scale-to-y', '-1',
  '-x', String(Math.min(Math.round(x * scale / page.w), scale - width)), '-y', String(Math.round(y * scale / page.w)),
  '-W', String(width), '-H', String(height)]);
const pixels = Buffer.alloc(width * height * 3);
for (let i = 0; i < pixels.length; i += 3) pixels.set(background, i);
for (let row = 0; row < Math.min(cut.h, height); row++) {
  cut.pixels.copy(pixels, row * width * 3, row * cut.w * 3, row * cut.w * 3 + Math.min(cut.w, width) * 3);
}

// The bottom 60 rows fade to the page's color, with opacity t^2.5 from
// t = 0 to 1 at the last row: the lines above keep their color, and the
// line the edge cuts softens. A page of no one color keeps the hard edge.
if (uniform) {
  for (let row = height - fade; row < height; row++) {
    const a = ((row - (height - fade)) / (fade - 1)) ** 2.5;
    for (let i = row * width * 3; i < (row + 1) * width * 3; i++) {
      pixels[i] = Math.round(pixels[i] + (background[i % 3] - pixels[i]) * a);
    }
  }
}

// the PNG, 8-bit RGB, each row with the filter whose bytes sum least, the
// heuristic of the PNG specification
const stride = width * 3;
const raw = Buffer.alloc(height * (stride + 1));
const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};
const filtered = Buffer.alloc(stride);
for (let row = 0; row < height; row++) {
  const line = pixels.subarray(row * stride, (row + 1) * stride);
  const above = row ? pixels.subarray((row - 1) * stride, row * stride) : Buffer.alloc(stride);
  let best = Infinity;
  for (let filter = 0; filter < 5; filter++) {
    let sum = 0;
    for (let i = 0; i < stride; i++) {
      const a = i >= 3 ? line[i - 3] : 0, b = above[i], c = i >= 3 ? above[i - 3] : 0;
      const predicted = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : paeth(a, b, c);
      filtered[i] = line[i] - predicted;
      sum += filtered[i] < 128 ? filtered[i] : 256 - filtered[i];
    }
    if (sum < best) {
      best = sum;
      raw[row * (stride + 1)] = filter;
      filtered.copy(raw, row * (stride + 1) + 1);
    }
  }
}
// (node:zlib's crc32 is in Node 22.2 and later)
const crcTable = Int32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
const crc32 = bytes => {
  let c = -1;
  for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};
const header = Buffer.alloc(13);
header.writeUInt32BE(width, 0);
header.writeUInt32BE(height, 4);
header.set([8, 2, 0, 0, 0], 8);
writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', header), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
