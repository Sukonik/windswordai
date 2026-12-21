import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { BLADE_ENGINES, BLADE_GROUPS, BLADE_TOOLS, plannedTools, toolBySlug } from "../lib/blade-tools.ts";

test("Sword Blade catalog: unique slugs, known groups, every tool has a blurb, and Radar is not carried over", () => {
  const slugs = BLADE_TOOLS.map((t) => t.slug);
  assert.equal(new Set(slugs).size, slugs.length);
  for (const t of BLADE_TOOLS) { assert.ok(BLADE_GROUPS.includes(t.group), t.slug); assert.ok(t.blurb && t.name, t.slug); assert.ok(t.emoji || t.icon, t.slug); }
  assert.ok(!BLADE_TOOLS.some((t) => /radar/i.test(`${t.slug}${t.name}`)));
  for (const n of ["Migrate", "Review", "Create", "Fox", "Assistant", "Gecko Check", "Shark OCR", "Badger Repair", "Your Library", "Search", "Owl Viewer"]) assert.ok(BLADE_TOOLS.some((t) => t.name === n), n);
  assert.deepEqual(BLADE_ENGINES.map((e) => e.short), ["STM", "CTT", "SFS"]);
});

test("ready tools have a real page; planned tools use /tools/<slug> and explain what they bring from BlackBowAI", () => {
  for (const t of BLADE_TOOLS.filter((x) => x.status === "ready")) {
    const dir = t.href === "/chat" ? "app/chat" : `app${t.href}`;
    assert.ok(existsSync(new URL(`../${dir}/page.tsx`, import.meta.url)), `${t.slug} -> ${dir}`);
  }
  for (const t of plannedTools()) { assert.equal(t.href, `/tools/${t.slug}`); assert.ok(t.fromBbai, t.slug); assert.equal(toolBySlug(t.slug), t); }
});
