// Crab Tracker Tool (CTT): a TypeScript port of BlackBowAI's backend/crab_tracker.py.
// Records what actually happened to each file in an append-only JSONL trail, and owns the ONLY code path
// allowed to create a destination file: verifiedCopy(). Sequence: preflight -> copy to a temp name ->
// verify size + SHA-256 -> atomically claim the final name -> log. The source is never moved, deleted,
// renamed or modified. Nothing is ever overwritten (collisions get a __1, __2 suffix).
import { createHash } from "node:crypto";
import { accessSync, appendFileSync, closeSync, constants, copyFileSync, createReadStream, existsSync, linkSync, openSync, statSync, unlinkSync, utimesSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { checkDestinationWritable, checkFreeSpace, isPathTooLong, isWithinRoot, sanitizeFilenameWindows, uniqueDestinationName } from "./safety.ts";

export const FILE_ID_PREFIX = "BBAI-";
export const FILE_ID_LENGTH = 10;
export const computeFileId = (sha256: string) => `${FILE_ID_PREFIX}${sha256.slice(0, FILE_ID_LENGTH).toUpperCase()}`;

/** Streaming SHA-256 so large files never load into memory. */
export function computeSha256(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path, { highWaterMark: 1 << 20 }).on("data", (c) => h.update(c)).on("error", reject).on("end", () => resolve(h.digest("hex")));
  });
}

export interface TrailEvent { timestamp: string; file_id: string; event_type: string; detail: Record<string, unknown> }
export interface CopyOutcome { status: "success" | "review" | "skipped" | "failed"; reason: string; finalPath: string | null; sha256: string | null; size: number | null }
export interface RollbackOutcome { destinationPath: string; fileId: string; status: "rolled_back" | "skipped_changed" | "skipped_missing" | "skipped_outside_root"; reason: string }
export interface RollbackSummary { runId: string; rolledBack: number; skippedChanged: number; skippedMissing: number; skippedOutsideRoot: number; outcomes: RollbackOutcome[] }

export class CrabTracker {
  readonly path: string;
  constructor(trailPath: string) {
    this.path = trailPath;
    closeSync(openSync(trailPath, "a")); // touch
  }

  /** Appends one event. Never rewrites prior lines: the trail is permanent once written (synchronous append, no interleaving). */
  logEvent(fileId: string, eventType: string, detail: Record<string, unknown>): void {
    const record: TrailEvent = { timestamp: new Date().toISOString().replace(/\.\d+Z$/, "Z"), file_id: fileId, event_type: eventType, detail };
    appendFileSync(this.path, `${JSON.stringify(record)}\n`, "utf8");
  }

  allEvents(): TrailEvent[] {
    return readFileSync(this.path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as TrailEvent);
  }
  getTrail(fileId: string) { return this.allEvents().filter((e) => e.file_id === fileId); }

  /** The file's current story: Pending Migration | Migrated | Rolled Back | Needs Review | Copy Failed. */
  passport(fileId: string) {
    const trail = this.getTrail(fileId);
    if (!trail.length) return undefined;
    const classified = trail.find((e) => e.event_type === "classified");
    const original = String((classified?.detail.file_path as string) ?? "");
    const moves = trail.filter((e) => ["copied", "moved", "rolled_back"].includes(e.event_type));
    const last = moves[moves.length - 1];
    const current = last ? String(last.event_type === "rolled_back" ? (last.detail.reverted_to ?? original) : (last.detail.destination_path ?? original)) : original;
    const lastType = trail[trail.length - 1].event_type;
    const status = lastType === "rolled_back" ? "Rolled Back" : moves.length ? (trail.some((e) => e.event_type === "override") ? "Migrated (Corrected)" : "Migrated")
      : lastType === "flagged_for_review" ? "Needs Review" : ["copy_preflight_failed", "copy_verify_failed"].includes(lastType) ? "Copy Failed" : "Pending Migration";
    return { fileId, originalPath: original, currentPath: current, status, eventCount: trail.length, lastUpdated: trail[trail.length - 1].timestamp };
  }

  private hasCopiedEventFor(fileId: string, destination: string, runId: string) {
    return this.getTrail(fileId).some((e) => e.event_type === "copied" && e.detail.run_id === runId && e.detail.destination_path === destination);
  }

  /** The only method allowed to create a destination file. Never moves, deletes, renames or modifies the source. */
  async verifiedCopy(a: { fileId: string; source: string; destRoot: string; destDir: string; filename: string; expectedSha256?: string; tag?: string; runId?: string }): Promise<CopyOutcome> {
    const { fileId, source, destRoot, destDir, filename } = a;
    const expected = a.expectedSha256 ?? "", tag = a.tag ?? "", runId = a.runId ?? "";
    const fail = (reason: string, event = "copy_preflight_failed", extra: Record<string, unknown> = {}): CopyOutcome => { this.logEvent(fileId, event, { reason, source_path: source, ...extra }); return { status: "failed", reason, finalPath: null, sha256: null, size: null }; };

    // --- source
    if (!existsSync(source) || !statSync(source).isFile()) { this.logEvent(fileId, "skipped", { reason: "source_missing", source_path: source }); return { status: "skipped", reason: "source_missing", finalPath: null, sha256: null, size: null }; }
    try { accessSync(source, constants.R_OK); } catch { return fail("source_unreadable"); }
    // --- destination must stay inside the approved root (checked before anything is created, and again after)
    if (!isWithinRoot(destDir, destRoot)) return fail("destination_escapes_approved_root", "copy_preflight_failed", { dest_dir: destDir, dest_root: destRoot });
    const writable = checkDestinationWritable(destDir);
    if (writable) return fail(writable, "copy_preflight_failed", { dest_dir: destDir });
    if (!isWithinRoot(destDir, destRoot)) return fail("destination_escapes_approved_root_after_creation", "copy_preflight_failed", { dest_dir: destDir });
    const sourceSize = statSync(source).size;
    const space = checkFreeSpace(destDir, sourceSize);
    if (space) return fail(space);
    // --- filename, path length
    const safeName = sanitizeFilenameWindows(filename);
    const candidate = join(destDir, safeName);
    if (isPathTooLong(candidate)) return fail("path_too_long", "copy_preflight_failed", { attempted_path: candidate });
    // --- has the source drifted since Analyze recorded it?
    const currentHash = await computeSha256(source);
    if (expected && currentHash !== expected) {
      this.logEvent(fileId, "flagged_for_review", { reason: "source_changed_since_analyze", source_path: source, recorded_sha256: expected, current_sha256: currentHash });
      return { status: "review", reason: "source_changed_since_analyze", finalPath: null, sha256: currentHash, size: sourceSize };
    }
    // --- interrupted-run recovery: identical content already at the exact intended name
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      try {
        if ((await computeSha256(candidate)) === currentHash) {
          const attributed = runId && this.hasCopiedEventFor(fileId, candidate, runId) ? runId : ""; // never annex another run's file
          this.logEvent(fileId, "copied", { source_path: source, destination_path: candidate, tag, action: "COPY", run_id: attributed, sha256: currentHash, size: statSync(candidate).size, verified: true, recovered: true });
          return { status: "success", reason: "recovered_existing_copy", finalPath: candidate, sha256: currentHash, size: statSync(candidate).size };
        }
      } catch { /* unreadable: fall through to the collision path */ }
    }
    // --- copy to temp, verify, atomically claim the final name
    const tmp = join(destDir, `.${fileId}.${safeName}.cftpart`);
    if (existsSync(tmp)) unlinkSync(tmp);
    this.logEvent(fileId, "copy_started", { source_path: source, temp_path: tmp });
    let finalDest: string, actualHash: string, actualSize: number;
    try {
      copyFileSync(source, tmp, constants.COPYFILE_EXCL);
      const st = statSync(source);
      utimesSync(tmp, st.atime, st.mtime); // keep timestamps like shutil.copy2
      actualSize = statSync(tmp).size;
      actualHash = await computeSha256(tmp);
      if (actualSize !== sourceSize || actualHash !== currentHash) throw new Error(`verification failed: size ${actualSize}/${sourceSize}, hash match=${actualHash === currentHash}`);
      finalDest = claimUniqueName(destDir, safeName, tmp);
    } catch (e) {
      if (existsSync(tmp)) unlinkSync(tmp);
      return fail((e as Error).message, "copy_verify_failed", { temp_path: tmp });
    }
    this.logEvent(fileId, "copied", { source_path: source, destination_path: finalDest, tag, action: "COPY", run_id: runId, sha256: actualHash, size: actualSize, verified: true });
    return { status: "success", reason: "", finalPath: finalDest, sha256: actualHash, size: actualSize };
  }

  /** Undo exactly the destination files ONE run created: never the source, never another run's files,
   *  never a file edited after the run copied it. Every action and every refusal is logged. */
  async rollbackRun(runId: string, destRoot: string): Promise<RollbackSummary> {
    const byDestination = new Map<string, { fileId: string; sha256: string; source: string }>();
    if (runId) for (const e of this.allEvents()) {
      if (e.event_type !== "copied" || e.detail.run_id !== runId || !e.detail.destination_path) continue;
      byDestination.set(String(e.detail.destination_path), { fileId: e.file_id, sha256: String(e.detail.sha256 ?? ""), source: String(e.detail.source_path ?? "") });
    }
    const out: RollbackOutcome[] = [];
    const tally = { rolledBack: 0, skippedChanged: 0, skippedMissing: 0, skippedOutsideRoot: 0 };
    const skip = (dest: string, fileId: string, status: RollbackOutcome["status"], reason: string, extra: Record<string, unknown> = {}) => {
      out.push({ destinationPath: dest, fileId, status, reason });
      this.logEvent(fileId, "rollback_skipped", { run_id: runId, destination_path: dest, reason, ...extra });
    };
    for (const [dest, { fileId, sha256, source }] of byDestination) {
      if (!existsSync(dest)) { tally.skippedMissing++; skip(dest, fileId, "skipped_missing", "destination_already_removed"); continue; }
      if (!isWithinRoot(dest, destRoot)) { tally.skippedOutsideRoot++; skip(dest, fileId, "skipped_outside_root", "destination_outside_approved_root"); continue; }
      let hash: string;
      try { hash = await computeSha256(dest); } catch (e) { tally.skippedChanged++; skip(dest, fileId, "skipped_changed", `unreadable: ${(e as Error).message}`); continue; }
      if (sha256 && hash !== sha256) { tally.skippedChanged++; skip(dest, fileId, "skipped_changed", "destination_changed_after_migration", { recorded_sha256: sha256, current_sha256: hash }); continue; }
      try { unlinkSync(dest); } catch (e) { tally.skippedChanged++; skip(dest, fileId, "skipped_changed", `delete_failed: ${(e as Error).message}`); continue; }
      tally.rolledBack++;
      out.push({ destinationPath: dest, fileId, status: "rolled_back", reason: "" });
      this.logEvent(fileId, "rolled_back", { run_id: runId, destination_path: dest, reverted_to: source });
    }
    return { runId, ...tally, outcomes: out };
  }
}

/** Atomically claim a destination name. A hardlink fails with EEXIST instead of overwriting, which is what stops two
 *  concurrent copies clobbering each other. Filesystems without hardlinks (e.g. exFAT USB drives) fall back to an
 *  exclusive copy, which also never overwrites. */
export function claimUniqueName(destDir: string, safeName: string, tmp: string, maxAttempts = 1000): string {
  let candidate = uniqueDestinationName(destDir, safeName);
  for (let i = 0; i < maxAttempts; i++) {
    try {
      try { linkSync(tmp, candidate); }
      catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === "EEXIST") throw e;
        copyFileSync(tmp, candidate, constants.COPYFILE_EXCL); // no hardlink support here
      }
      unlinkSync(tmp);
      return candidate;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      candidate = uniqueDestinationName(destDir, safeName);
    }
  }
  throw new Error(`could not claim a unique destination name for '${safeName}' after ${maxAttempts} attempts`);
}

export const trailPathFor = (dir: string) => join(dir, "crab_trail.jsonl");
export const ensureParent = (p: string) => dirname(p);
