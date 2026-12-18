/**
 * Generates the PWA icons at build time so no binary assets live in git.
 * Draws the Tabsy mark (a coin split mango/ink on a mango field) pixel by
 * pixel and encodes PNG with Node's built-in zlib.
 */
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MANGO = [0xff, 0xb4, 0x00];
const INK = [0x14, 0x21, 0x3d];
const WHITE = [0xff, 0xff, 0xff];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, pixelAt) {
  const raw = Buffer.alloc(size * (size * 3 + 1));
  let offset = 0;
  for (let y = 0; y < size; y++) {
    raw[offset++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const [r, g, b] = pixelAt(x, y);
      raw[offset++] = r;
      raw[offset++] = g;
      raw[offset++] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function makeIcon(size, padRatio) {
  const centre = size / 2;
  const radius = centre * (1 - padRatio * 2);
  return encodePng(size, (x, y) => {
    const dx = x + 0.5 - centre;
    const dy = y + 0.5 - centre;
    if (dx * dx + dy * dy > radius * radius) return MANGO;
    return dx < 0 ? INK : WHITE;
  });
}

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(publicDir, { recursive: true });
writeFileSync(join(publicDir, "icon-192.png"), makeIcon(192, 0.16));
writeFileSync(join(publicDir, "icon-512.png"), makeIcon(512, 0.16));
writeFileSync(join(publicDir, "icon-maskable-512.png"), makeIcon(512, 0.24));
writeFileSync(join(publicDir, "apple-touch-icon.png"), makeIcon(180, 0.16));

// favicon.ico: ICO container wrapping a 32x32 PNG (supported by all
// modern browsers), so /favicon.ico never 404s.
const faviconPng = makeIcon(32, 0.08);
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // reserved
icoHeader.writeUInt16LE(1, 2); // type: icon
icoHeader.writeUInt16LE(1, 4); // image count
const icoEntry = Buffer.alloc(16);
icoEntry[0] = 32; // width
icoEntry[1] = 32; // height
icoEntry[2] = 0; // palette colours
icoEntry[3] = 0; // reserved
icoEntry.writeUInt16LE(1, 4); // colour planes
icoEntry.writeUInt16LE(32, 6); // bits per pixel
icoEntry.writeUInt32LE(faviconPng.length, 8);
icoEntry.writeUInt32LE(6 + 16, 12); // offset of PNG data
writeFileSync(
  join(publicDir, "favicon.ico"),
  Buffer.concat([icoHeader, icoEntry, faviconPng]),
);
console.log("Generated PWA icons and favicon.ico in public/");
