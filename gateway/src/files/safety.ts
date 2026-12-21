// Folder- and filename-safety checks: a TypeScript port of BlackBowAI's backend/folder_safety.py.
// Small, independently testable functions used by the verified-copy sequence in crab.ts.
import { randomBytes } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, realpathSync, statSync, statfsSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";

export const WINDOWS_RESERVED_NAMES = new Set(["CON", "PRN", "AUX", "NUL", ...Array.from({ length: 9 }, (_, i) => `COM${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `LPT${i + 1}`)]);
const WINDOWS_INVALID = /[<>:"/\\|?*]/g;
/** Conservative ceiling (not the literal 260) so the ".<id>.<name>.cftpart" temp name still fits. */
export const MAX_SAFE_PATH_LENGTH = 240;

/** Never trust a suggested filename. Strips characters Windows forbids, reserved device names, and trailing dots/spaces. */
export function sanitizeFilenameWindows(name: string): string {
  if (!name) return "file";
  let stem = name, suffix = "";
  const dot = name.lastIndexOf(".");
  if (dot > 0) { stem = name.slice(0, dot); suffix = name.slice(dot); } // a leading dot is part of the stem
  let cleaned = stem.replace(WINDOWS_INVALID, "_").replace(/[ .]+$/, "") || "file";
  if (WINDOWS_RESERVED_NAMES.has(cleaned.toUpperCase())) cleaned = `_${cleaned}`;
  // Windows silently strips trailing dots/spaces from the whole name, which could make two names collide unnoticed.
  return (cleaned + suffix.replace(WINDOWS_INVALID, "_")).replace(/[ .]+$/, "") || "file";
}

export const isPathTooLong = (path: string, limit = MAX_SAFE_PATH_LENGTH) => path.length > limit;

/** Never overwrites: if the name is taken, appends __1, __2 ... checked against the real filesystem each time. */
export function uniqueDestinationName(destDir: string, filename: string): string {
  let candidate = join(destDir, filename);
  if (!existsSync(candidate)) return candidate;
  const ext = extname(filename);
  const stem = basename(filename, ext);
  for (let n = 1; ; n++) {
    candidate = join(destDir, `${stem}__${n}${ext}`);
    if (!existsSync(candidate)) return candidate;
  }
}

/** Reason string if destDir can't be created and written to, else null. Creates destDir as a side effect (that's the point). */
export function checkDestinationWritable(destDir: string): string | null {
  try {
    mkdirSync(destDir, { recursive: true });
    const probe = join(destDir, `.cft_write_test_${randomBytes(8).toString("hex")}`);
    writeFileSync(probe, "");
    unlinkSync(probe);
  } catch (e) { return `destination not writable: ${(e as Error).message}`; }
  return null;
}

export function checkFreeSpace(destDir: string, requiredBytes: number, margin = 1.1): string | null {
  try {
    const s = statfsSync(destDir);
    const free = Number(s.bavail) * Number(s.bsize);
    const needed = Math.floor(requiredBytes * margin);
    if (free < needed) return `insufficient free space: needs ~${needed} bytes, ${free} available`;
  } catch (e) { return `could not check free space: ${(e as Error).message}`; }
  return null;
}

function realOrResolve(p: string): string {
  // Resolve symlinks where the path exists; otherwise resolve the nearest existing ancestor and re-append the rest.
  const abs = resolve(p);
  try { return realpathSync(abs); } catch { /* not created yet */ }
  const parent = dirname(abs);
  return parent === abs ? abs : join(realOrResolve(parent), basename(abs));
}

/** True if `path`, once resolved (following symlinks), is `root` itself or a genuine descendant. Never throws. */
export function isWithinRoot(path: string, root: string): boolean {
  try {
    const p = realOrResolve(path), r = realOrResolve(root);
    return p === r || p.startsWith(r.endsWith(sep) ? r : r + sep);
  } catch { return false; }
}

export function checkSourceReadable(dir: string): string | null {
  if (!existsSync(dir)) return "source folder does not exist";
  if (!statSync(dir).isDirectory()) return "source path exists but is not a folder";
  try { accessSync(dir, constants.R_OK); } catch { return "source folder is not readable"; }
  return null;
}

/** Live-validation counterpart to checkDestinationWritable: no side effects. */
export function checkDestinationCreatableOrWritable(dir: string): string | null {
  if (existsSync(dir)) {
    if (!statSync(dir).isDirectory()) return "destination path exists but is not a folder";
    try { accessSync(dir, constants.W_OK); } catch { return "destination folder exists but is not writable"; }
    return null;
  }
  const parent = dirname(resolve(dir));
  if (!existsSync(parent) || !statSync(parent).isDirectory()) return `parent folder does not exist: ${parent}`;
  try { accessSync(parent, constants.W_OK); } catch { return "destination folder doesn't exist yet and its parent isn't writable -- can't create it"; }
  return null;
}

/** Rejects identical roots and unsafe nesting either way (copies would be re-scanned as new input). */
export function checkNestedOrIdentical(sourceRoot: string, destRoot: string): string | null {
  let s: string, d: string;
  try { s = realOrResolve(sourceRoot); d = realOrResolve(destRoot); } catch (e) { return `could not resolve source/destination paths: ${(e as Error).message}`; }
  if (s === d) return "source and destination folders are identical";
  const inside = (child: string, parent: string) => child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
  if (inside(d, s)) return "destination folder is nested inside the source folder -- it would be re-scanned as new input on the next Analyze run";
  if (inside(s, d)) return "source folder is nested inside the destination folder";
  return null;
}
