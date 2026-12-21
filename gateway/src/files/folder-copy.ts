// Folder copy in two separate steps, following BlackBowAI's safety rules:
//   1. planFolderCopy (Analyze): reads the source and returns a manifest. It writes NOTHING to the destination,
//      and never sets approval: every row starts "pending".
//   2. applyFolderCopy (Apply): copies only rows a human explicitly approved, each through CrabTracker.verifiedCopy().
// Originals are never modified, moved, renamed or deleted. Nothing is overwritten. Every path is verified to stay
// inside the destination root. Optional sorting (keep structure, or group by document type) and optional renaming
// are decided in the plan, so they are visible and approvable before anything is copied.
import { randomBytes } from "node:crypto";
import { lstatSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { CrabTracker, computeFileId, computeSha256, type CopyOutcome } from "./crab.ts";
import { checkDestinationCreatableOrWritable, checkDestinationWritable, checkNestedOrIdentical, checkSourceReadable, isWithinRoot, sanitizeFilenameWindows, uniqueDestinationName } from "./safety.ts";

export type SortMode = "keep" | "by_type";
export type RenameMode = "keep" | "tidy";

export interface PlanOptions {
  sort?: SortMode;
  rename?: RenameMode;
  /** Optional text put in front of every file name (after tidying). */
  prefix?: string;
}

export interface PlanRow {
  id: string;
  /** Path relative to the source folder, with "/" separators. */
  source_relative_path: string;
  file_name: string;
  size: number;
  sha256: string;
  file_id: string;
  /** Subfolder inside the destination folder ("" = top level), using "/" separators. */
  suggested_folder: string;
  suggested_filename: string;
  /** Analyze never sets this to "approved": only an explicit human action does. */
  approval_status: "pending" | "approved" | "excluded";
}

export interface Plan {
  version: 1;
  created_at: string;
  source_root: string;
  /** Name of the folder being copied; it becomes the new folder's name inside the destination parent. */
  folder_name: string;
  options: Required<PlanOptions>;
  rows: PlanRow[];
  /** Every directory under the source, so empty folders are kept too. */
  directories: string[];
  skipped: { path: string; reason: string }[];
  totals: { files: number; bytes: number; directories: number };
}

const OS_JUNK = new Set([".ds_store", "thumbs.db", "desktop.ini", ".localized", "icon\r"]);
const TYPE_FOLDERS: [string, string[]][] = [
  ["Documents", [".pdf", ".doc", ".docx", ".rtf", ".odt", ".txt", ".md", ".pages"]],
  ["Spreadsheets", [".xls", ".xlsx", ".xlsm", ".csv", ".ods", ".numbers"]],
  ["Presentations", [".ppt", ".pptx", ".key", ".odp"]],
  ["Images", [".jpg", ".jpeg", ".png", ".gif", ".tif", ".tiff", ".bmp", ".heic", ".webp", ".svg"]],
  ["Email", [".msg", ".eml", ".pst", ".ost", ".mbox"]],
  ["Audio and video", [".mp3", ".wav", ".m4a", ".mp4", ".mov", ".avi", ".mkv"]],
  ["Archives", [".zip", ".7z", ".rar", ".tar", ".gz"]],
];
export const typeFolderFor = (fileName: string) => TYPE_FOLDERS.find(([, exts]) => exts.includes(extname(fileName).toLowerCase()))?.[0] ?? "Other";

/** "  My__Report  final .pdf" -> "My Report final.pdf". Never changes the extension. */
export function tidyName(name: string): string {
  const ext = extname(name);
  const stem = basename(name, ext).replace(/[_\s]+/g, " ").replace(/\.{2,}/g, ".").trim();
  return `${stem || "file"}${ext}`;
}

function walk(root: string, rel: string, out: { files: string[]; dirs: string[]; skipped: Plan["skipped"] }) {
  const abs = rel ? join(root, rel) : root;
  let entries: import("node:fs").Dirent[];
  try { entries = readdirSync(abs, { withFileTypes: true }); } catch (e) { out.skipped.push({ path: rel || ".", reason: `unreadable folder: ${(e as Error).message}` }); return; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (OS_JUNK.has(e.name.toLowerCase())) { out.skipped.push({ path: r, reason: "operating system file" }); continue; }
    const st = lstatSync(join(root, r));
    if (st.isSymbolicLink()) { out.skipped.push({ path: r, reason: "shortcut/symlink: not followed" }); continue; }
    if (st.isDirectory()) { out.dirs.push(r); walk(root, r, out); }
    else if (st.isFile()) out.files.push(r);
    else out.skipped.push({ path: r, reason: "not a regular file" });
  }
}

/** Analyze. Reads and hashes the source; writes nothing to any destination and approves nothing. */
export async function planFolderCopy(sourceRoot: string, opts: PlanOptions = {}, tracker?: CrabTracker): Promise<Plan> {
  const bad = checkSourceReadable(sourceRoot);
  if (bad) throw new Error(bad);
  const options: Required<PlanOptions> = { sort: opts.sort ?? "keep", rename: opts.rename ?? "keep", prefix: opts.prefix ?? "" };
  const found = { files: [] as string[], dirs: [] as string[], skipped: [] as Plan["skipped"] };
  walk(sourceRoot, "", found);

  const rows: PlanRow[] = [];
  let bytes = 0;
  for (const rel of found.files) {
    const abs = join(sourceRoot, rel);
    const size = statSync(abs).size;
    const sha256 = await computeSha256(abs);
    const fileName = basename(rel);
    const dir = dirname(rel) === "." ? "" : dirname(rel);
    let name = options.rename === "tidy" ? tidyName(fileName) : fileName;
    if (options.prefix) name = `${options.prefix}${name}`;
    const row: PlanRow = {
      id: `row_${rows.length + 1}`, source_relative_path: rel, file_name: fileName, size, sha256, file_id: computeFileId(sha256),
      suggested_folder: options.sort === "by_type" ? typeFolderFor(fileName) : dir,
      suggested_filename: sanitizeFilenameWindows(name), approval_status: "pending",
    };
    rows.push(row);
    bytes += size;
    tracker?.logEvent(row.file_id, "classified", { file_path: abs, source_relative_path: rel, tag: row.suggested_folder, suggested_filename: row.suggested_filename });
  }
  return {
    version: 1, created_at: new Date().toISOString(), source_root: sourceRoot, folder_name: basename(sourceRoot.replace(/[\\/]+$/, "")),
    options, rows, directories: found.dirs, skipped: found.skipped, totals: { files: rows.length, bytes, directories: found.dirs.length },
  };
}

/** The explicit human action. Returns a new plan; the analyzer itself never calls this. */
export function approveRows(plan: Plan, which: "all" | string[]): Plan {
  const ids = which === "all" ? null : new Set(which);
  return { ...plan, rows: plan.rows.map((r) => (r.approval_status !== "excluded" && (!ids || ids.has(r.id)) ? { ...r, approval_status: "approved" as const } : r)) };
}
export function excludeRows(plan: Plan, ids: string[]): Plan {
  const set = new Set(ids);
  return { ...plan, rows: plan.rows.map((r) => (set.has(r.id) ? { ...r, approval_status: "excluded" as const } : r)) };
}

export interface ApplyResult {
  run_id: string;
  destination_folder: string;
  copied: number;
  skipped_not_approved: number;
  review: number;
  failed: number;
  bytes_copied: number;
  rows: { id: string; source_relative_path: string; status: CopyOutcome["status"] | "not_approved"; reason: string; destination_path: string | null }[];
}

/** Check a destination before anything is created. No side effects. */
export function checkCopyTarget(sourceRoot: string, destParent: string, folderName = basename(sourceRoot)): string | null {
  const bad = checkSourceReadable(sourceRoot) ?? checkDestinationCreatableOrWritable(destParent);
  if (bad) return bad;
  return checkNestedOrIdentical(sourceRoot, join(destParent, folderName)) ?? checkNestedOrIdentical(sourceRoot, destParent);
}

/** Apply. Copies only approved rows into <destParent>/<folder name>, never overwriting (an existing folder gets a __1 suffix). */
export async function applyFolderCopy(plan: Plan, destParent: string, tracker: CrabTracker, opts: { folderName?: string; runId?: string; onProgress?: (done: number, total: number, current: string) => void } = {}): Promise<ApplyResult> {
  const folderName = sanitizeFilenameWindows(opts.folderName ?? plan.folder_name);
  const problem = checkCopyTarget(plan.source_root, destParent, folderName);
  if (problem) throw new Error(problem);
  const writable = checkDestinationWritable(destParent);
  if (writable) throw new Error(writable);

  const destRoot = uniqueDestinationName(destParent, folderName); // never merge into or overwrite an existing folder
  const nested = checkNestedOrIdentical(plan.source_root, destRoot);
  if (nested) throw new Error(nested);
  const made = checkDestinationWritable(destRoot);
  if (made) throw new Error(made);
  if (!isWithinRoot(destRoot, destParent)) throw new Error("destination escapes the chosen folder");

  const runId = opts.runId ?? `run_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`;
  // Keep empty folders too (only for "keep" sorting, where the folder structure is the point).
  if (plan.options.sort === "keep") for (const d of plan.directories) { const target = join(destRoot, ...d.split("/")); if (isWithinRoot(target, destRoot)) checkDestinationWritable(target); }

  const result: ApplyResult = { run_id: runId, destination_folder: destRoot, copied: 0, skipped_not_approved: 0, review: 0, failed: 0, bytes_copied: 0, rows: [] };
  let done = 0;
  for (const row of plan.rows) {
    opts.onProgress?.(done++, plan.rows.length, row.source_relative_path);
    if (row.approval_status !== "approved") { result.skipped_not_approved++; result.rows.push({ id: row.id, source_relative_path: row.source_relative_path, status: "not_approved", reason: row.approval_status, destination_path: null }); continue; }
    const out = await tracker.verifiedCopy({
      fileId: row.file_id, source: join(plan.source_root, ...row.source_relative_path.split("/")), destRoot,
      destDir: row.suggested_folder ? join(destRoot, ...row.suggested_folder.split("/")) : destRoot,
      filename: row.suggested_filename, expectedSha256: row.sha256, tag: row.suggested_folder, runId,
    });
    if (out.status === "success") { result.copied++; result.bytes_copied += out.size ?? 0; }
    else if (out.status === "review") result.review++; else result.failed++;
    result.rows.push({ id: row.id, source_relative_path: row.source_relative_path, status: out.status, reason: out.reason, destination_path: out.finalPath });
  }
  opts.onProgress?.(plan.rows.length, plan.rows.length, "");
  tracker.logEvent(`RUN-${runId}`, "run_finished", { run_id: runId, source_root: plan.source_root, destination_folder: destRoot, copied: result.copied, failed: result.failed, review: result.review, not_approved: result.skipped_not_approved });
  return result;
}

