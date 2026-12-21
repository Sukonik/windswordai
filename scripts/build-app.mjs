// Builds the downloadable WindSwordAI Local app for THIS operating system (run it on each OS; CI does).
//   macOS  -> build/app/WindSwordAI Local.app           (double-click; right-click > Open the first time: it is unsigned)
//   Windows-> build/app/WindSwordAI Local/               (WindSwordAI Local.exe + out/)
//   Linux  -> build/app/WindSwordAI Local/              (windsword + out/)
// Steps: UI build -> bundle the gateway -> Node single-executable app -> lay out the folder/.app.
// Usage: node scripts/build-app.mjs [--skip-ui]
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, "..");
const os = process.platform;
const run = (cmd, args, opts = {}) => { const r = spawnSync(cmd, args, { stdio: "inherit", cwd: root, ...opts }); if (r.status !== 0) { console.error(`\nFailed: ${cmd} ${args.join(" ")}`); process.exit(r.status ?? 1); } };
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const version = process.env.WINDSWORD_APP_VERSION || pkg.version;

const out = join(root, "build", "app");
const work = join(root, "build", "work");
rmSync(out, { recursive: true, force: true }); rmSync(work, { recursive: true, force: true });
mkdirSync(out, { recursive: true }); mkdirSync(work, { recursive: true });

if (!process.argv.includes("--skip-ui")) run(process.execPath, [join(root, "scripts", "build-local.mjs")]);
if (!existsSync(join(root, "out", "index.html"))) { console.error("The UI build (out/) is missing."); process.exit(1); }

// 1. Bundle the gateway (TypeScript, no runtime dependencies) into one CommonJS file.
const esbuild = require("esbuild");
await esbuild.build({ entryPoints: [join(root, "gateway", "app-entry.ts")], bundle: true, platform: "node", target: "node22", format: "cjs", outfile: join(work, "windsword.cjs"), logLevel: "warning", define: { "import.meta.url": '"file:///windsword"' } });

// 2. Single executable: the running Node binary + the bundle as a SEA blob.
writeFileSync(join(work, "sea-config.json"), JSON.stringify({ main: join(work, "windsword.cjs"), output: join(work, "sea-prep.blob"), disableExperimentalSEAWarning: true }));
run(process.execPath, ["--experimental-sea-config", join(work, "sea-config.json")]);
const exeName = os === "win32" ? "windsword.exe" : "windsword";
const exe = join(work, exeName);
copyFileSync(process.execPath, exe);
if (os !== "win32") chmodSync(exe, 0o755);
if (os === "darwin") spawnSync("codesign", ["--remove-signature", exe], { stdio: "inherit" });
const postject = join(root, "node_modules", ".bin", os === "win32" ? "postject.cmd" : "postject");
run(postject, [exe, "NODE_SEA_BLOB", join(work, "sea-prep.blob"), "--sentinel-fuse", "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2", ...(os === "darwin" ? ["--macho-segment-name", "NODE_SEA"] : [])], { shell: os === "win32" });
if (os === "darwin") run("codesign", ["--sign", "-", exe]); // ad-hoc: required for the binary to run on Apple Silicon; not a developer-ID signature

// 3. Lay it out.
const appName = "WindSwordAI Local";
if (os === "darwin") {
  const app = join(out, `${appName}.app`);
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true }); mkdirSync(join(app, "Contents", "Resources"), { recursive: true });
  copyFileSync(exe, join(app, "Contents", "MacOS", "windsword"));
  cpSync(join(root, "out"), join(app, "Contents", "Resources", "out"), { recursive: true });
  const icon = join(root, "public", "icons", "AppIcon.icns");
  if (existsSync(icon)) copyFileSync(icon, join(app, "Contents", "Resources", "AppIcon.icns"));
  writeFileSync(join(app, "Contents", "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>${appName}</string>
<key>CFBundleDisplayName</key><string>${appName}</string>
<key>CFBundleIdentifier</key><string>ai.windsword.local</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleExecutable</key><string>windsword</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>LSMinimumSystemVersion</key><string>11.0</string>
<key>LSUIElement</key><true/>
<key>NSHighResolutionCapable</key><true/>
</dict></plist>
`);
  run("codesign", ["--force", "--deep", "--sign", "-", app]); // ad-hoc seal of the whole bundle
  console.log(`\nBuilt ${app}`);
} else {
  const dir = join(out, appName);
  mkdirSync(dir, { recursive: true });
  copyFileSync(exe, join(dir, os === "win32" ? `${appName}.exe` : "windsword"));
  cpSync(join(root, "out"), join(dir, "out"), { recursive: true });
  writeFileSync(join(dir, "README.txt"), `WindSwordAI Local ${version}\n\nDouble-click "${os === "win32" ? `${appName}.exe` : "windsword"}". Your browser opens WindSwordAI. Everything stays on this computer.\n${os === "win32" ? 'Windows may show "Windows protected your PC": choose More info, then Run anyway (the app is not code-signed yet).\n' : ""}Your files are only copied, never changed or deleted. Close it from the Quit button in the app.\n`);
  console.log(`\nBuilt ${dir}`);
}
