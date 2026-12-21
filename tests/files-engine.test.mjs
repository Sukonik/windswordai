import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { CrabTracker, computeFileId } from "../gateway/src/files/crab.ts";
import { applyFolderCopy, approveRows, checkCopyTarget, excludeRows, planFolderCopy, tidyName, typeFolderFor } from "../gateway/src/files/folder-copy.ts";
import { checkNestedOrIdentical, isWithinRoot, sanitizeFilenameWindows, uniqueDestinationName } from "../gateway/src/files/safety.ts";

const sha = (p) => createHash("sha256").update(readFileSync(p)).digest("hex");
function tree(root) { // relative path -> sha256 (files) / "dir" (folders), for exact before/after comparison
  const out = {};
  const walk = (rel) => { for (const name of readdirSync(join(root, rel)).sort()) { const r = rel ? `${rel}/${name}` : name; const st = lstatSync(join(root, r)); if (st.isDirectory()) { out[r] = "dir"; walk(r); } else if (st.isFile()) out[r] = sha(join(root, r)); else out[r] = "link"; } };
  walk("");
  return out;
}

/** A synthetic "Folder X" like a real matter folder: nesting, spaces, unicode, duplicates, empty folder, a symlink, OS junk. */
function makeWorld() {
  const base = mkdtempSync(join(tmpdir(), "ws-files-"));
  const parentA = join(base, "Parent A"), parentB = join(base, "Parent B");
  const src = join(parentA, "Smith Matter");
  mkdirSync(join(src, "Pleadings"), { recursive: true }); mkdirSync(join(src, "Emails"), { recursive: true }); mkdirSync(join(src, "Empty Folder"), { recursive: true }); mkdirSync(parentB, { recursive: true });
  writeFileSync(join(src, "Complaint  FINAL_v2 .pdf"), "complaint bytes");
  writeFileSync(join(src, "Pleadings", "Answer.docx"), "answer bytes");
  writeFileSync(join(src, "Pleadings", "notes.txt"), "notes in pleadings");
  writeFileSync(join(src, "Emails", "notes.txt"), "notes in emails"); // same name, different folder
  writeFileSync(join(src, "Emails", "re ünïcode ✓.eml"), "unicode name bytes");
  writeFileSync(join(src, "CON.txt"), "reserved name on Windows");
  writeFileSync(join(src, ".DS_Store"), "junk");
  symlinkSync(join(src, "Complaint  FINAL_v2 .pdf"), join(src, "shortcut.pdf"));
  utimesSync(join(src, "Complaint  FINAL_v2 .pdf"), new Date("2024-01-02"), new Date("2024-01-02"));
  return { base, parentA, parentB, src, trail: new CrabTracker(join(base, "crab_trail.jsonl")) };
}

test("Analyze writes nothing to the destination, skips junk and symlinks, and never approves", async () => {
  const w = makeWorld();
  const before = tree(w.parentB);
  const plan = await planFolderCopy(w.src, {}, w.trail);
  assert.deepEqual(tree(w.parentB), before, "destination untouched");
  assert.equal(plan.totals.files, 6);
  assert.ok(plan.rows.every((r) => r.approval_status === "pending"), "every row starts pending");
  assert.deepEqual(plan.skipped.map((s) => s.path).sort(), [".DS_Store", "shortcut.pdf"]);
  assert.deepEqual(plan.directories.sort(), ["Emails", "Empty Folder", "Pleadings"]);
  assert.ok(w.trail.allEvents().some((e) => e.event_type === "classified"), "the audit trail records classification");
});

test("Apply copies nothing until a human approves rows", async () => {
  const w = makeWorld();
  const plan = await planFolderCopy(w.src, {}, w.trail);
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.equal(r.copied, 0);
  assert.equal(r.skipped_not_approved, 6);
  assert.deepEqual(readdirSync(w.parentB).length ? readdirSync(join(w.parentB, "Smith Matter")).filter((n) => !["Pleadings", "Emails", "Empty Folder"].includes(n)) : [], [], "no files created");
});

test("the Mac test: copy a folder from one parent to another: same structure, byte-identical files, timestamps kept, source untouched", async () => {
  const w = makeWorld();
  const sourceBefore = tree(w.src);
  const plan = approveRows(await planFolderCopy(w.src, {}, w.trail), "all");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.equal(r.failed, 0); assert.equal(r.review, 0); assert.equal(r.copied, 6);
  const dest = join(w.parentB, "Smith Matter");
  assert.equal(r.destination_folder, dest);
  const copied = tree(dest);
  const renamed = { "CON.txt": "_CON.txt", "Complaint  FINAL_v2 .pdf": "Complaint  FINAL_v2.pdf" }; // Windows-safe names
  for (const [rel, h] of Object.entries(sourceBefore)) { if (rel === ".DS_Store" || rel === "shortcut.pdf") continue; assert.equal(copied[renamed[rel] ?? rel], h, `${rel} copied identically`); }
  assert.equal(copied["Empty Folder"], "dir", "empty folders are kept");
  assert.equal(existsSync(join(dest, "shortcut.pdf")), false, "symlinks are not followed");
  assert.equal(statSync(join(dest, "Complaint  FINAL_v2.pdf")).mtime.toISOString(), new Date("2024-01-02").toISOString(), "modified time preserved");
  assert.deepEqual(tree(w.src), sourceBefore, "the source folder is exactly as it was: nothing moved, renamed or deleted");
  assert.ok(readdirSync(dest, { recursive: true }).every((n) => !String(n).endsWith(".cftpart")), "no temp files left behind");
});

test("nothing is ever overwritten: a second copy goes into 'Smith Matter__1'", async () => {
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src, {}, w.trail), "all");
  const a = await applyFolderCopy(plan, w.parentB, w.trail);
  writeFileSync(join(a.destination_folder, "Pleadings", "Answer.docx"), "someone edited the first copy");
  const b = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.equal(b.destination_folder, join(w.parentB, "Smith Matter__1"));
  assert.equal(readFileSync(join(a.destination_folder, "Pleadings", "Answer.docx"), "utf8"), "someone edited the first copy", "the first copy is untouched");
  assert.equal(b.copied, 6);
});

test("sorting by type groups files, and same-named files from different folders both survive (__1)", async () => {
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src, { sort: "by_type" }, w.trail), "all");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  const dest = r.destination_folder;
  assert.deepEqual(readdirSync(dest).sort(), ["Documents", "Email"]);
  assert.deepEqual(readdirSync(join(dest, "Documents")).sort(), ["Answer.docx", "Complaint  FINAL_v2.pdf", "_CON.txt", "notes.txt", "notes__1.txt"]);
  assert.equal(r.failed, 0);
  assert.equal(typeFolderFor("a.XLSX"), "Spreadsheets");
  assert.equal(typeFolderFor("noext"), "Other");
});

test("optional rename: tidy names, add a prefix, and Windows-unsafe names are made safe", async () => {
  assert.equal(tidyName("  My__Report   final .pdf"), "My Report final.pdf");
  assert.equal(sanitizeFilenameWindows("CON.txt"), "_CON.txt");
  assert.equal(sanitizeFilenameWindows('a<b>c:"d".txt'), "a_b_c__d_.txt");
  assert.equal(sanitizeFilenameWindows("name. "), "name");
  assert.equal(sanitizeFilenameWindows(".hidden"), ".hidden");
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src, { rename: "tidy", prefix: "2026-" }, w.trail), "all");
  const row = plan.rows.find((r) => r.file_name.startsWith("Complaint"));
  assert.equal(row.suggested_filename, "2026-Complaint FINAL v2.pdf");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.ok(existsSync(join(r.destination_folder, "2026-Complaint FINAL v2.pdf")));
  assert.ok(existsSync(join(w.src, "Complaint  FINAL_v2 .pdf")), "the original keeps its name");
});

test("excluded rows are not copied; only approved rows move forward", async () => {
  const w = makeWorld();
  let plan = await planFolderCopy(w.src, {}, w.trail);
  const emails = plan.rows.filter((r) => r.suggested_folder === "Emails").map((r) => r.id);
  plan = approveRows(excludeRows(plan, emails), "all");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.equal(r.copied, 4);
  assert.equal(existsSync(join(r.destination_folder, "Emails", "notes.txt")), false);
});

test("a destination inside the source, or identical to it, is refused before anything is created", async () => {
  const w = makeWorld();
  assert.match(checkNestedOrIdentical(w.src, w.src), /identical/);
  assert.match(checkNestedOrIdentical(w.src, join(w.src, "Pleadings")), /nested inside the source/);
  assert.match(checkNestedOrIdentical(join(w.src, "Pleadings"), w.src), /source folder is nested inside/);
  assert.equal(checkNestedOrIdentical(w.src, w.parentB), null);
  const plan = approveRows(await planFolderCopy(w.src), "all");
  const before = tree(w.src);
  await assert.rejects(applyFolderCopy(plan, w.src, w.trail), /nested|identical/);
  assert.match(checkCopyTarget(w.src, join(w.src, "Pleadings")), /nested/);
  assert.deepEqual(tree(w.src), before);
  assert.match(checkCopyTarget(join(w.base, "nope"), w.parentB), /does not exist/);
});

test("if a source file changes after Analyze, it is flagged for review and not copied", async () => {
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src, {}, w.trail), "all");
  writeFileSync(join(w.src, "Pleadings", "Answer.docx"), "edited after analyze");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  assert.equal(r.review, 1);
  assert.equal(r.copied, 5);
  const row = r.rows.find((x) => x.source_relative_path === "Pleadings/Answer.docx");
  assert.equal(row.status, "review");
  assert.equal(row.reason, "source_changed_since_analyze");
  assert.equal(existsSync(join(r.destination_folder, "Pleadings", "Answer.docx")), false);
});

test("a destination path that escapes the approved root (../) is refused and nothing is written outside", async () => {
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src), "all");
  const evil = { ...plan, rows: plan.rows.map((r) => ({ ...r, suggested_folder: "../../escaped" })) };
  const before = tree(w.base);
  const r = await applyFolderCopy(evil, w.parentB, w.trail);
  assert.equal(r.copied, 0);
  assert.equal(r.failed, 6);
  assert.ok(r.rows.every((x) => x.reason === "destination_escapes_approved_root"));
  assert.equal(existsSync(join(w.base, "escaped")), false);
  assert.equal(existsSync(join(w.parentB, "escaped")), false);
  const after = tree(w.base);
  assert.deepEqual(Object.keys(after).filter((k) => !(k in before) && !k.startsWith("Parent B/Smith Matter") && k !== "crab_trail.jsonl"), []);
  assert.equal(isWithinRoot(join(w.parentB, "x", "..", ".."), w.parentB), false);
});

test("a symlink planted inside the destination cannot redirect a copy outside it", async () => {
  const w = makeWorld();
  const outside = join(w.base, "Outside"); mkdirSync(outside);
  const plan = approveRows(await planFolderCopy(w.src, { sort: "by_type" }), "all");
  // Pre-plant: the future destination folder will contain a "Documents" link pointing outside.
  const dest = join(w.parentB, "Smith Matter"); mkdirSync(dest, { recursive: true });
  symlinkSync(outside, join(dest, "Documents"));
  const r = await applyFolderCopy(plan, w.parentB, w.trail); // goes into "Smith Matter__1", so also check the direct case below
  assert.equal(readdirSync(outside).length, 0, "nothing escaped via an existing link");
  const direct = await w.trail.verifiedCopy({ fileId: "BBAI-TEST000001", source: join(w.src, "Complaint  FINAL_v2 .pdf"), destRoot: dest, destDir: join(dest, "Documents"), filename: "x.pdf" });
  assert.equal(direct.status, "failed");
  assert.match(direct.reason, /escapes_approved_root/);
  assert.equal(readdirSync(outside).length, 0);
  assert.equal(r.failed, 0);
});

test("the Crab Trail records the whole story, and rollback removes only this run's untouched copies", async () => {
  const w = makeWorld();
  const plan = approveRows(await planFolderCopy(w.src, {}, w.trail), "all");
  const r = await applyFolderCopy(plan, w.parentB, w.trail);
  const row = plan.rows.find((x) => x.file_name === "Answer.docx");
  assert.equal(w.trail.passport(row.file_id).status, "Migrated");
  assert.equal(computeFileId(row.sha256), row.file_id);
  const types = new Set(w.trail.allEvents().map((e) => e.event_type));
  for (const t of ["classified", "copy_started", "copied", "run_finished"]) assert.ok(types.has(t), t);

  writeFileSync(join(r.destination_folder, "Pleadings", "notes.txt"), "edited after the copy");
  const rb = await w.trail.rollbackRun(r.run_id, r.destination_folder);
  assert.equal(rb.skippedChanged, 1, "an edited copy is not deleted");
  assert.equal(rb.rolledBack, 5);
  assert.ok(existsSync(join(r.destination_folder, "Pleadings", "notes.txt")));
  assert.equal(existsSync(join(r.destination_folder, "Pleadings", "Answer.docx")), false);
  assert.equal(w.trail.passport(row.file_id).status, "Rolled Back");
  assert.ok(existsSync(join(w.src, "Pleadings", "Answer.docx")), "rollback never touches the source");
  const again = await w.trail.rollbackRun(r.run_id, r.destination_folder);
  assert.equal(again.rolledBack, 0, "rolling back twice is safe");
});

test("uniqueDestinationName never returns an existing path; trail lines are valid JSON, one per event", () => {
  const dir = mkdtempSync(join(tmpdir(), "ws-uniq-"));
  writeFileSync(join(dir, "a.pdf"), "1"); writeFileSync(join(dir, "a__1.pdf"), "2");
  assert.equal(uniqueDestinationName(dir, "a.pdf"), join(dir, "a__2.pdf"));
  const t = new CrabTracker(join(dir, "t.jsonl")); t.logEvent("F", "x", { a: 1 }); t.logEvent("F", "y", {});
  assert.equal(readFileSync(join(dir, "t.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).length, 2);
  assert.equal(relative(dir, join(dir, "t.jsonl")), "t.jsonl");
});
