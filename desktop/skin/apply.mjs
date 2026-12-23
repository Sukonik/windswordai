// Applies the WindSwordAI skin to a checkout of BlackBowAI, in place. BlackBowAI stays the single source of truth:
// this only renames, repaints and trims. It FAILS LOUDLY if BlackBowAI changes in a way that breaks an assumption,
// so a skin never silently half-applies.
// Usage: node desktop/skin/apply.mjs <path-to-blackbowai-checkout> [--platform mac|windows]
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(process.argv[2] ?? "");
const platform = process.argv.includes("--platform") ? process.argv[process.argv.indexOf("--platform") + 1] : "mac";
if (!process.argv[2] || !existsSync(join(root, "frontend", "index.html"))) { console.error("Usage: node desktop/skin/apply.mjs <blackbowai checkout> [--platform mac|windows]"); process.exit(1); }

const VERSION = process.env.WINDSWORD_DESKTOP_VERSION || "0.2.0";
const log = [];
const rd = (p) => readFileSync(join(root, p), "utf8");
const wr = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); };
function must(cond, msg) { if (!cond) { console.error(`SKIN FAILED: ${msg}`); process.exit(2); } }
function replaceOnce(s, from, to, what) { must(s.includes(from), `expected text not found (${what})`); return s.replace(from, to); }

// 1. Frontend: brand text, logo, skin files, Radar hidden.
let html = rd("frontend/index.html");
html = replaceOnce(html, "<title>BlackBowAI 14 Beta 4</title>", "<title>WindSwordAI</title>", "page title");
const mark = /<div class="brand-mark" title="BlackBowAI">[\s\S]*?<\/svg>\s*<\/div>/;
must(mark.test(html), "brand mark block not found");
html = html.replace(mark, '<div class="brand-mark" title="WindSwordAI"><img src="img/windsword-mark.webp" alt="" height="36"></div>');
html = replaceOnce(html, "Legal archive intelligence", "Secure legal AI workspace", "tagline");
html = replaceOnce(html, '<link rel="stylesheet" href="styles.css">', '<link rel="stylesheet" href="styles.css">\n<link rel="stylesheet" href="windsword-skin.css">\n<script src="windsword-skin.js"></script>', "stylesheet link");
html = html.replace(/BlackBowAI/g, "WindSwordAI");
wr("frontend/index.html", html);
for (const f of ["frontend/app.js", "frontend/create.js"]) {
  let js = rd(f);
  js = js.replace("Golden Archer is BlackBowAI's default brand identity", "Sapphire Night is WindSwordAI's default look");
  wr(f, js.replace(/BlackBowAI/g, "WindSwordAI"));
}
for (const f of ["frontend/bb14-loader/splash.html", "frontend/bb14-loader/splash.js", "frontend/bb14-loader/splash.css"]) if (existsSync(join(root, f))) wr(f, rd(f).replace(/BlackBowAI/g, "WindSwordAI"));
copyFileSync(join(here, "windsword-skin.css"), join(root, "frontend", "windsword-skin.css"));
copyFileSync(join(here, "windsword-skin.js"), join(root, "frontend", "windsword-skin.js"));
mkdirSync(join(root, "frontend", "img"), { recursive: true });
copyFileSync(join(here, "assets", "windsword-mark.webp"), join(root, "frontend", "img", "windsword-mark.webp"));
log.push("frontend: renamed, sapphire default, steel/graphite surfaces, WindSwordAI mark, Radar hidden");

// 2. Backend: the only visible BlackBowAI strings are export names and workbook titles.
let pe = rd("backend/platform_exports.py");
must(pe.includes('f"BlackBowAI_{platform'), "export filename pattern not found");
wr("backend/platform_exports.py", pe.replace(/BlackBowAI/g, "WindSwordAI"));
log.push("backend: export files are named WindSwordAI_<Platform>_<Type>_<date>");

// 3. Desktop shell: window title, menu text, bundle config, icons.
let lib = rd("desktop/src-tauri/src/lib.rs");
lib = lib.replace(/"([^"\n]*)BlackBowAI 14 Beta 4([^"\n]*)"/g, '"$1WindSwordAI$2"').replace(/"([^"\n]*)BlackBowAI([^"\n]*)"/g, (m, a, b) => (m.includes("customer-guide/") ? m : `"${a}WindSwordAI${b}"`));
wr("desktop/src-tauri/src/lib.rs", lib);

const conf = JSON.parse(rd("desktop/src-tauri/tauri.conf.json"));
conf.productName = "WindSwordAI";
conf.version = VERSION;
conf.identifier = "ai.windsword.desktop";
conf.bundle.targets = platform === "mac" ? ["app", "dmg"] : ["nsis"];
conf.bundle.shortDescription = "Secure legal AI workspace";
// Lightweight variant: no bundled OCR tools, no customer guide, and never the Authority Pack (its redistribution is gated).
conf.bundle.resources = {};
delete conf.bundle.windows;
conf.plugins["deep-link"].desktop.schemes = ["windswordai"];
if (platform === "mac") conf.bundle.macOS = { minimumSystemVersion: "11.0", signingIdentity: "-" };
wr("desktop/src-tauri/tauri.conf.json", `${JSON.stringify(conf, null, 2)}\n`);

log.push(`desktop: WindSwordAI ${VERSION}, ai.windsword.desktop, ${conf.bundle.targets.join("+")}, no bundled resources`);

console.log(log.map((l) => `  skin: ${l}`).join("\n"));
