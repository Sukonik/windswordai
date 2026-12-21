import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

const catalog = JSON.parse(readFileSync(new URL("../lib/versions.json", import.meta.url), "utf8"));

test("version catalog: unique ids, newest first, valid commits, and every screenshot file exists", () => {
  const ids = catalog.versions.map((v) => v.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  const dates = catalog.versions.map((v) => v.date);
  assert.deepEqual([...dates].sort().reverse(), dates, "newest first");
  for (const v of catalog.versions) {
    assert.match(v.commit, /^[0-9a-f]{7,40}$/, `${v.id} commit`);
    assert.ok(v.version && v.name && v.summary && Array.isArray(v.highlights) && v.highlights.length, `${v.id} fields`);
    for (const f of v.screenshots) assert.ok(existsSync(new URL(`../public/versions/${v.dir ?? v.id}/${f}`, import.meta.url)), `${v.id}/${f}`);
  }
});

test("screenshots in the catalog are synthetic review captures only (no real data folders)", () => {
  for (const v of catalog.versions) for (const f of v.screenshots) assert.match(f, /^[a-z0-9._-]+\.(png|jpg|webp)$/i);
});
