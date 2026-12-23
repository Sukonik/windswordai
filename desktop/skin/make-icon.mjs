// Builds the 1024px app icon (the chosen stone WindSwordAI tile, rounded, transparent corners) for `tauri icon`.
// Usage: node desktop/skin/make-icon.mjs <out.png>
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const out = resolve(process.argv[2] ?? "build/windsword-icon-1024.png");
const src = fileURLToPath(new URL("../../brand-source/icon-pack/winged_sword_on_ancient_stone.png", import.meta.url));
const meta = await sharp(src).metadata();
const c = Math.round(meta.width * 0.028); // the supplied tile has black corners: crop just inside the rounded edge
const base = await sharp(src).extract({ left: c, top: c, width: meta.width - 2 * c, height: meta.height - 2 * c }).resize(1024, 1024).toBuffer();
const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024"><rect width="1024" height="1024" rx="228" fill="#fff"/></svg>`);
mkdirSync(dirname(out), { recursive: true });
await sharp(base).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png({ compressionLevel: 9 }).toFile(out);
console.log(`icon: ${out}`);
