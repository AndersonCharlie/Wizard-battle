/* Generate on-brand PNG app icons with zero dependencies (Node zlib only).
   Deep-purple field + the wizard's glowing fireball. Full-bleed so it doubles
   as a maskable icon. Run: node scripts/gen-icons.mjs */
import zlib from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
mkdirSync(OUT, { recursive: true });

const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (t) => (t < 0 ? 0 : t > 1 ? 1 : t);
const mix = (c1, c2, t) => [lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t)];

function pixel(nx, ny) {
  // vertical purple gradient background
  let col = mix([74, 54, 143], [26, 18, 45], clamp((ny + 0.5)));
  // subtle vignette
  const dC = Math.hypot(nx, ny);
  col = mix(col, [16, 11, 28], clamp((dC - 0.45) * 1.4));

  // fireball centered slightly high
  const fx = 0.0, fy = -0.04, fr = 0.30;
  const d = Math.hypot(nx - fx, ny - fy) / fr;
  if (d < 1.15) {
    let fire;
    if (d < 0.30) fire = [255, 246, 208];
    else if (d < 0.58) fire = mix([255, 246, 208], [255, 198, 90], clamp((d - 0.30) / 0.28));
    else if (d < 0.82) fire = mix([255, 198, 90], [255, 140, 43], clamp((d - 0.58) / 0.24));
    else fire = mix([255, 140, 43], [214, 69, 22], clamp((d - 0.82) / 0.33));
    const a = d < 1.0 ? 1 : clamp((1.15 - d) / 0.15); // soft glow edge
    col = mix(col, fire, a);
  }

  // a couple of arcane sparkle stars
  const stars = [[-0.30, -0.30, 0.022], [0.32, 0.10, 0.018], [0.18, -0.34, 0.014]];
  for (const [sx, sy, sr] of stars) {
    const sd = Math.hypot(nx - sx, ny - sy);
    if (sd < sr) col = mix(col, [233, 227, 245], clamp(1 - sd / sr));
  }
  return col;
}

function buildPNG(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1)); // each row: 1 filter byte + RGBA
  let p = 0;
  for (let y = 0; y < size; y++) {
    raw[p++] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;
      const ny = (y + 0.5) / size - 0.5;
      const c = pixel(nx, ny);
      raw[p++] = Math.round(clamp(c[0] / 255) * 255);
      raw[p++] = Math.round(clamp(c[1] / 255) * 255);
      raw[p++] = Math.round(clamp(c[2] / 255) * 255);
      raw[p++] = 255;
    }
  }
  const idat = zlib.deflateSync(raw, { level: 9 });

  const crcTable = (() => {
    const t = new Int32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
    return t;
  })();
  const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const tb = Buffer.from(type, "ascii");
    const body = Buffer.concat([tb, data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0);
    return Buffer.concat([len, body, crc]);
  };

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([sig, chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}

for (const [name, size] of [["icon-192.png", 192], ["icon-512.png", 512], ["icon-maskable-512.png", 512], ["apple-touch-icon.png", 180], ["favicon.png", 64]]) {
  writeFileSync(join(OUT, name), buildPNG(size));
  console.log("wrote", name, size + "x" + size);
}
