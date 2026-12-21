// Renders the Sumpad mark into ../icons/*.png and ../favicon.svg.
// Node built-ins only. Run: node tools/make-icons.cjs
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BG = [0x2a, 0x46, 0xd8];
const WHITE = [255, 255, 255];
const SOFT = [0x9f, 0xad, 0xf0];

// The mark on a 1000-unit square: two entries with their amounts, a plus, and the total.
// Each bar: x, y, width, height, colour (fully rounded ends).
const BARS = [
  [190, 235, 290, 84, SOFT], [620, 235, 190, 84, WHITE],
  [190, 405, 200, 84, SOFT], [540, 405, 270, 84, WHITE],
  [463, 570, 347, 30, SOFT],
  [190, 698, 200, 72, SOFT], [254, 634, 72, 200, SOFT],
  [463, 676, 347, 116, WHITE],
];
const CORNER = 225;

function inRound(x, y, rx, ry, w, h, r) {
  if (x < rx || y < ry || x > rx + w || y > ry + h) return false;
  const cx = Math.max(rx + r, Math.min(x, rx + w - r));
  const cy = Math.max(ry + r, Math.min(y, ry + h - r));
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function render(size, { rounded = false, scale = 1 } = {}) {
  const SS = size < 64 ? 8 : 4;
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const ux = ((x + (sx + 0.5) / SS) / size) * 1000;
      const uy = ((y + (sy + 0.5) / SS) / size) * 1000;
      if (rounded && !inRound(ux, uy, 0, 0, 1000, 1000, CORNER)) continue;
      const mx = (ux - 500) / scale + 500;
      const my = (uy - 500) / scale + 500;
      let c = BG;
      for (const [bx, by, bw, bh, col] of BARS) {
        if (inRound(mx, my, bx, by, bw, bh, Math.min(bw, bh) / 2)) c = col;
      }
      r += c[0]; g += c[1]; b += c[2]; a++;
    }
    const o = (y * size + x) * 4;
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  return px;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(zlib.crc32(body) >>> 0, body.length + 4);
  return out;
}

function png(size, rgba, alpha) {
  const bpp = alpha ? 4 : 3;
  const raw = Buffer.alloc(size * (size * bpp + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    rgba.copy(raw, y * (size * bpp + 1) + 1 + x * bpp, (y * size + x) * 4, (y * size + x) * 4 + bpp);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const root = path.join(__dirname, '..');
fs.mkdirSync(path.join(root, 'icons'), { recursive: true });
const write = (name, size, opts, alpha) =>
  fs.writeFileSync(path.join(root, 'icons', name), png(size, render(size, opts), alpha));

write('icon-180.png', 180, {}, false); // apple-touch-icon: opaque square, iOS rounds it
write('icon-192.png', 192, { rounded: true }, true);
write('icon-512.png', 512, { rounded: true }, true);
write('icon-maskable-512.png', 512, { scale: 0.82 }, false);
write('favicon-32.png', 32, { rounded: true, scale: 1.12 }, true);

const hex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
fs.writeFileSync(path.join(root, 'favicon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"><rect width="1000" height="1000" rx="${CORNER}" fill="${hex(BG)}"/>` +
  BARS.map(([x, y, w, h, c]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(w, h) / 2}" fill="${hex(c)}"/>`).join('') +
  '</svg>\n');
console.log('icons written');
