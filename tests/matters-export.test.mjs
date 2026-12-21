import test from "node:test";
import assert from "node:assert/strict";
import { MatterStore, looksLikePerson } from "../gateway/src/matters/store.ts";
import { buildClioExport, csvCell, tables, toCsv, toJson, validateClioExport, PlatformExportError } from "../gateway/src/matters/export.ts";
import { toXlsx } from "../gateway/src/matters/xlsx.ts";

const AT = new Date("2026-12-21T12:00:00Z");
const clock = () => AT;
const REVIEWER = "reviewer.one";

/** Synthetic data only. */
function seed() {
  const s = new MatterStore(undefined, clock);
  const alice = s.proposeContact({ sourcePath: "Clients/Alice Example", name: "Alice Example", email: "alice@example.test" });
  const alice2 = s.proposeContact({ sourcePath: "Clients/Alice Example (copy)", name: "alice  example", email: "ALICE@example.test" });
  const city = s.proposeContact({ sourcePath: "Clients/City of Example", name: "City of Example" });
  const m1 = s.proposeMatter({ sourcePath: "Matters/Boardwalk License", name: "Boardwalk License" });
  const m2 = s.proposeMatter({ sourcePath: "Matters/Zoning Appeal", name: "Zoning Appeal" });
  return { s, alice, alice2, city, m1, m2 };
}
const approveAll = (s, ids) => { for (const [k, id] of ids) s.decide(k, id, "approved", REVIEWER); };

test("proposals are never approved by analyze; only a named human can approve", () => {
  const { s, alice, m1 } = seed();
  assert.equal(alice.status, "proposed");
  assert.throws(() => s.decide("contact", alice.id, "approved", "analyze"), /human reviewer/);
  assert.throws(() => s.decide("matter", m1.id, "approved", ""), /human reviewer/);
  assert.equal(s.exportable().contacts.length, 0, "nothing exports until approved");
});

test("ids come from the exact source path; case/spacing lookalikes stay separate and are flagged", () => {
  const s = new MatterStore(undefined, clock);
  const a = s.proposeMatter({ sourcePath: "Matters/Smith Co", name: "Smith Co" });
  const b = s.proposeMatter({ sourcePath: "Matters/smith  co", name: "smith co" });
  assert.notEqual(a.id, b.id);
  assert.equal(s.proposeMatter({ sourcePath: "Matters/Smith Co", name: "x" }).id, a.id, "same path, same id");
  const snap = s.snapshot();
  assert.deepEqual(snap.matters[a.id].lookalikeOf, [b.id]);
  assert.deepEqual(snap.matters[b.id].lookalikeOf, [a.id]);
});

test("contact detection is conservative: organizations are never guessed as people", () => {
  assert.equal(looksLikePerson("Alice Example"), true);
  for (const n of ["City of Example", "Example LLC", "Planning Board", "Alice", "Smith & Jones Associates"]) assert.equal(looksLikePerson(n), false, n);
});

test("export includes only approved, non-stale records, with the client taken from an explicit link", () => {
  const { s, alice, city, m1, m2 } = seed();
  approveAll(s, [["contact", alice.id], ["matter", m1.id], ["matter", m2.id]]);
  s.link(m1.id, alice.id, { role: "client" }, REVIEWER); // sole linked contact
  s.link(m1.id, city.id, { role: "adverse" }, REVIEWER); // proposed => not exportable, so ignored
  const x = buildClioExport(s.snapshot(), { generatedAt: AT });
  assert.equal(x.schema_version, "1.0");
  assert.deepEqual(x.contacts.map((c) => c.name), ["Alice Example"]);
  assert.equal(x.matters.length, 1);
  assert.equal(x.matters[0].client_contact_id, alice.id);
  // m2 is approved but has no explicit link: review, never guessed.
  assert.deepEqual(x.review.map((r) => [r.matter_id, r.reason]), [[m2.id, "no_client_link"]]);
  s.markStale("matter", m1.id, true);
  assert.equal(buildClioExport(s.snapshot()).matters.length, 0, "stale records drop out");
});

test("two exportable links with no primary is ambiguous (review); a primary resolves it", () => {
  const { s, alice, city, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["contact", city.id], ["matter", m1.id]]);
  s.link(m1.id, alice.id, {}, REVIEWER);
  s.link(m1.id, city.id, {}, REVIEWER);
  assert.equal(buildClioExport(s.snapshot()).review[0].reason, "ambiguous_client");
  s.setPrimary(m1.id, city.id, REVIEWER);
  const x = buildClioExport(s.snapshot());
  assert.equal(x.matters[0].client_contact_id, city.id);
  assert.equal(x.review.length, 0);
  assert.equal(x.matters[0].contact_links.filter((l) => l.primary).length, 1);
});

test("a matter linked only to an unapproved contact goes to review", () => {
  const { s, city, m1 } = seed();
  approveAll(s, [["matter", m1.id]]);
  s.link(m1.id, city.id, { primary: true }, REVIEWER);
  assert.equal(buildClioExport(s.snapshot()).review[0].reason, "client_not_exportable");
});

test("lookalike matters are held for review rather than exported", () => {
  const s = new MatterStore(undefined, clock);
  const c = s.proposeContact({ sourcePath: "C/Alice Example", name: "Alice Example" });
  const a = s.proposeMatter({ sourcePath: "M/Smith Co", name: "Smith Co" });
  const b = s.proposeMatter({ sourcePath: "M/smith co", name: "smith co" });
  approveAll(s, [["contact", c.id], ["matter", a.id], ["matter", b.id]]);
  s.link(a.id, c.id, {}, REVIEWER); s.link(b.id, c.id, {}, REVIEWER);
  const x = buildClioExport(s.snapshot());
  assert.equal(x.matters.length, 0);
  assert.deepEqual(x.review.map((r) => r.reason), ["lookalike_path", "lookalike_path"]);
});

test("duplicate contacts merge (by email, else name+kind) under one stable id; matters point at the canonical id", () => {
  const { s, alice, alice2, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["contact", alice2.id], ["matter", m1.id]]);
  s.link(m1.id, alice2.id, { role: "client" }, REVIEWER);
  const x = buildClioExport(s.snapshot());
  assert.equal(x.contacts.length, 1);
  const canonical = [alice.id, alice2.id].sort()[0];
  assert.equal(x.contacts[0].id, canonical);
  assert.deepEqual(x.contacts[0].aliases, [alice.id, alice2.id].filter((i) => i !== canonical));
  assert.equal(x.matters[0].client_contact_id, canonical);
});

test("idempotency: same content gives the same export_id regardless of time; any change gives a new one", () => {
  const { s, alice, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["matter", m1.id]]);
  s.link(m1.id, alice.id, {}, REVIEWER);
  const a = buildClioExport(s.snapshot(), { generatedAt: new Date("2026-01-01") });
  const b = buildClioExport(s.snapshot(), { generatedAt: new Date("2027-01-01") });
  assert.equal(a.export_id, b.export_id);
  s.rename("contact", alice.id, "Alice B. Example", REVIEWER);
  assert.notEqual(buildClioExport(s.snapshot()).export_id, a.export_id);
});

test("a corrupt store raises PlatformExportError: no partial export", () => {
  const { s, alice, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["matter", m1.id]]);
  s.link(m1.id, alice.id, {}, REVIEWER);
  const good = s.snapshot();
  const cases = [
    null, "nope", { ...good, version: 2 }, { ...good, audit: undefined },
    { ...good, matters: { [m1.id]: { ...good.matters[m1.id], links: [{ contactId: "con_missing", primary: true }] } } },
    { ...good, contacts: { [alice.id]: { ...good.contacts[alice.id], status: "maybe" } } },
    { ...good, matters: { [m1.id]: { ...good.matters[m1.id], links: [{ contactId: alice.id, primary: true }, { contactId: alice.id, primary: true }] } } },
  ];
  for (const bad of cases) assert.throws(() => buildClioExport(bad), PlatformExportError);
});

test("validation rejects a malformed export before it can be written", () => {
  const { s, alice, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["matter", m1.id]]);
  s.link(m1.id, alice.id, {}, REVIEWER);
  const x = buildClioExport(s.snapshot());
  validateClioExport(x);
  assert.throws(() => validateClioExport({ ...x, schema_version: "9" }), PlatformExportError);
  assert.throws(() => validateClioExport({ ...x, counts: { ...x.counts, matters: 5 } }), PlatformExportError);
  assert.throws(() => validateClioExport({ ...x, matters: [{ ...x.matters[0], client_contact_id: "con_zzz" }] }), PlatformExportError);
});

test("CSV and Excel are views of the same data; formula-looking cells are neutralized", () => {
  const s = new MatterStore(undefined, clock);
  const c = s.proposeContact({ sourcePath: "C/Evil", name: '=HYPERLINK("http://x.test")', kind: "organization", email: "e@example.test" });
  const m = s.proposeMatter({ sourcePath: "M/One", name: 'Smith, "Jr." matter' });
  approveAll(s, [["contact", c.id], ["matter", m.id]]);
  s.link(m.id, c.id, {}, REVIEWER);
  const x = buildClioExport(s.snapshot());
  assert.equal(csvCell("=1+1"), "'=1+1");
  assert.equal(csvCell("+5"), "'+5");
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
  const csv = toCsv(x);
  assert.deepEqual(Object.keys(csv), ["contacts.csv", "matters.csv", "review.csv"]);
  assert.match(csv["contacts.csv"], /'=HYPERLINK/);
  assert.match(csv["matters.csv"], /"Smith, ""Jr."" matter"/);
  assert.equal(csv["contacts.csv"].split("\r\n")[0], "contact_id,name,type,email,phone,aliases");
  const xlsx = toXlsx(tables(x));
  assert.equal(xlsx.subarray(0, 2).toString(), "PK");
  const text = xlsx.toString("latin1");
  for (const part of ["[Content_Types].xml", "xl/workbook.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet3.xml"]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("<f>"), "no formulas are ever written");
});

test("the store audits every change with the actor, and re-proposing never resets a decision", () => {
  const { s, alice } = seed();
  s.decide("contact", alice.id, "approved", REVIEWER);
  s.proposeContact({ sourcePath: "Clients/Alice Example", name: "Alice Example" });
  assert.equal(s.snapshot().contacts[alice.id].status, "approved");
  const audit = s.snapshot().audit;
  assert.ok(audit.some((a) => a.action === "approved" && a.actor === REVIEWER && a.id === alice.id));
  assert.ok(audit.every((a) => a.ts === AT.toISOString()));
});

test("JSON output is stable and versioned", () => {
  const { s, alice, m1 } = seed();
  approveAll(s, [["contact", alice.id], ["matter", m1.id]]);
  s.link(m1.id, alice.id, {}, REVIEWER);
  const x = buildClioExport(s.snapshot(), { generatedAt: AT });
  assert.equal(toJson(x), toJson(JSON.parse(toJson(x))));
  assert.match(toJson(x), /"schema_version": "1.0"/);
});
