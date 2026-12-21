// Clio-oriented export (ported from BBAI's platform_exports.py, from the handoff spec).
// Reads only approved, non-stale records. A matter's client comes ONLY from an explicit link:
// the primary contact, or the sole linked exportable contact. No client => review list, never guessed.
// A corrupt store raises PlatformExportError: no partial export. JSON is primary; CSV/Excel are views of it.
import { createHash } from "node:crypto";
import { MatterStore, MatterStoreError, type Contact } from "./store.ts";

export const EXPORT_SCHEMA_VERSION = "1.0";

export class PlatformExportError extends Error {}

export interface ExportContact { id: string; name: string; kind: "person" | "organization"; email: string | null; phone: string | null; aliases: string[] }
export interface ExportMatter { id: string; name: string; client_contact_id: string; contact_links: { contact_id: string; role: string | null; primary: boolean }[] }
export interface ReviewItem { matter_id: string; matter_name: string; reason: "no_client_link" | "ambiguous_client" | "client_not_exportable" | "lookalike_path" }
export interface ClioExport {
  schema_version: string;
  /** Idempotency key: identical content always yields the same key, so re-importing never duplicates records. */
  export_id: string;
  generated_at: string;
  counts: { contacts: number; matters: number; review: number };
  contacts: ExportContact[];
  matters: ExportMatter[];
  review: ReviewItem[];
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** Same person/org => one contact: by email, else by name + kind. The lowest id is canonical; the rest become aliases. */
function dedupeContacts(contacts: Contact[]): { out: ExportContact[]; canonical: Map<string, string> } {
  const sorted = [...contacts].sort((a, b) => a.id.localeCompare(b.id));
  const byKey = new Map<string, ExportContact>();
  const canonical = new Map<string, string>();
  for (const c of sorted) {
    const key = c.email ? `e:${c.email.toLowerCase()}` : `n:${c.kind}:${norm(c.name)}`;
    const hit = byKey.get(key);
    if (hit) { canonical.set(c.id, hit.id); hit.aliases.push(c.id); if (!hit.phone && c.phone) hit.phone = c.phone; continue; }
    const ec: ExportContact = { id: c.id, name: c.name, kind: c.kind, email: c.email ?? null, phone: c.phone ?? null, aliases: [] };
    byKey.set(key, ec);
    canonical.set(c.id, c.id);
  }
  return { out: [...byKey.values()].sort((a, b) => a.id.localeCompare(b.id)), canonical };
}

export function buildClioExport(snapshot: unknown, opts: { generatedAt?: Date } = {}): ClioExport {
  let store: MatterStore;
  try { store = new MatterStore(snapshot); } catch (err) {
    if (err instanceof MatterStoreError) throw new PlatformExportError(err.message);
    throw err;
  }
  const { contacts, matters } = store.exportable();
  const { out: outContacts, canonical } = dedupeContacts(contacts);
  const exportableIds = new Set(contacts.map((c) => c.id));

  const exported: ExportMatter[] = [];
  const review: ReviewItem[] = [];
  for (const m of [...matters].sort((a, b) => a.id.localeCompare(b.id))) {
    const flag = (reason: ReviewItem["reason"]) => review.push({ matter_id: m.id, matter_name: m.name, reason });
    if (m.lookalikeOf?.length) { flag("lookalike_path"); continue; }
    const linked = m.links.filter((l) => exportableIds.has(l.contactId));
    if (m.links.length === 0) { flag("no_client_link"); continue; }
    if (linked.length === 0) { flag("client_not_exportable"); continue; }
    const primary = linked.find((l) => l.primary);
    // Distinct canonical contacts: two links to the same (deduplicated) person are not ambiguous.
    const distinct = new Set(linked.map((l) => canonical.get(l.contactId)));
    const chosen = primary ?? (distinct.size === 1 ? linked[0] : undefined);
    if (!chosen) { flag("ambiguous_client"); continue; }
    const seen = new Set<string>();
    const links = linked.map((l) => ({ contact_id: canonical.get(l.contactId)!, role: l.role ?? null, primary: l === chosen })).filter((l) => (seen.has(l.contact_id) ? false : (seen.add(l.contact_id), true)));
    exported.push({ id: m.id, name: m.name, client_contact_id: canonical.get(chosen.contactId)!, contact_links: links });
  }

  const body = { contacts: outContacts, matters: exported, review };
  const result: ClioExport = {
    schema_version: EXPORT_SCHEMA_VERSION,
    export_id: `exp_${createHash("sha256").update(JSON.stringify([EXPORT_SCHEMA_VERSION, body])).digest("hex").slice(0, 24)}`,
    generated_at: (opts.generatedAt ?? new Date()).toISOString(),
    counts: { contacts: outContacts.length, matters: exported.length, review: review.length },
    ...body,
  };
  validateClioExport(result);
  return result;
}

/** Validation before anything is written. Throws on the first problem; never returns a partial result. */
export function validateClioExport(x: unknown): asserts x is ClioExport {
  const bad = (why: string): never => { throw new PlatformExportError(`Export failed validation: ${why}.`); };
  if (!x || typeof x !== "object") return bad("not an object");
  const e = x as Partial<ClioExport>;
  if (e.schema_version !== EXPORT_SCHEMA_VERSION) bad("schema_version");
  if (typeof e.export_id !== "string" || !/^exp_[0-9a-f]{24}$/.test(e.export_id)) bad("export_id");
  if (typeof e.generated_at !== "string" || Number.isNaN(Date.parse(e.generated_at))) bad("generated_at");
  if (!Array.isArray(e.contacts) || !Array.isArray(e.matters) || !Array.isArray(e.review)) bad("missing sections");
  const contactIds = new Set<string>();
  for (const c of e.contacts!) {
    if (!c.id || !c.name || contactIds.has(c.id)) bad(`contact ${c.id ?? "?"}`);
    contactIds.add(c.id);
  }
  const matterIds = new Set<string>();
  for (const m of e.matters!) {
    if (!m.id || !m.name || matterIds.has(m.id)) bad(`matter ${m.id ?? "?"}`);
    matterIds.add(m.id);
    if (!contactIds.has(m.client_contact_id)) bad(`matter ${m.id} has no client`);
    if (!m.contact_links.every((l) => contactIds.has(l.contact_id))) bad(`matter ${m.id} links a missing contact`);
    if (m.contact_links.filter((l) => l.primary).length !== 1 || !m.contact_links.find((l) => l.primary && l.contact_id === m.client_contact_id)) bad(`matter ${m.id} primary`);
  }
  const c = e.counts;
  if (!c || c.contacts !== e.contacts!.length || c.matters !== e.matters!.length || c.review !== e.review!.length) bad("counts");
}

/** Stable, human-diffable JSON. Re-running on the same data yields the same bytes apart from generated_at. */
export const toJson = (x: ClioExport) => `${JSON.stringify(x, null, 2)}\n`;

// ----- CSV: views of the same data -----

/** Cells that start with = + - @ tab or CR are prefixed with ' so spreadsheets never run them as formulas. */
export function csvCell(v: string | number | boolean | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (rows: (string | number | boolean | null)[][]) => `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;

export interface Table { name: string; rows: (string | number | boolean | null)[][] }

/** The one place that defines the tabular view; CSV and Excel both come from it. */
export function tables(x: ClioExport): Table[] {
  const nameOf = new Map(x.contacts.map((c) => [c.id, c.name]));
  return [
    { name: "contacts", rows: [["contact_id", "name", "type", "email", "phone", "aliases"], ...x.contacts.map((c) => [c.id, c.name, c.kind, c.email, c.phone, c.aliases.join(";")])] },
    { name: "matters", rows: [["matter_id", "matter_name", "client_contact_id", "client_name", "other_contacts"], ...x.matters.map((m) => [m.id, m.name, m.client_contact_id, nameOf.get(m.client_contact_id) ?? "", m.contact_links.filter((l) => !l.primary).map((l) => `${nameOf.get(l.contact_id) ?? l.contact_id}${l.role ? ` (${l.role})` : ""}`).join("; ")])] },
    { name: "review", rows: [["matter_id", "matter_name", "reason"], ...x.review.map((r) => [r.matter_id, r.matter_name, r.reason])] },
  ];
}

export const toCsv = (x: ClioExport): Record<string, string> => Object.fromEntries(tables(x).map((t) => [`${t.name}.csv`, csv(t.rows)]));
