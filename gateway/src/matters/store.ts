// Matter / Contact proposal store: a TypeScript port of BlackBowAI's backend/matter_store.py
// (blackbowai9 @ e07ac6d, Migration Focus PR 4, issue #269). Same rules and record shapes:
//   * Every source folder is only ever a PROPOSAL (proposed -> approved | rejected).
//   * Ambiguous names, the same folder name under different parents, and names that collide after
//     normalization are FLAGGED, never silently merged or auto-approved.
//   * Ids are stable: hash of kind + EXACT folder path. A decision is never reset by re-proposing;
//     a folder that disappears keeps its record, marked `stale`.
//   * Human edits are sacred: re-proposing refreshes ONLY technical/source facts.
//   * Matter <-> Contact relationships are explicit (link / unlink), never inferred.
//   * exportable(kind) = approved AND not stale: the only thing exports may read.
//   * Every edit, link, unlink and decision is audited with before/after values.
// Persistence differs from the desktop app: this class is pure in-memory logic over a snapshot
// (`toJSON()`); the caller stores it (database per firm, online). A corrupt snapshot throws.
import { createHash } from "node:crypto";

export const SCHEMA_VERSION = 1;
export const MAX_DEPTH = 6;
export type Status = "proposed" | "approved" | "rejected";
export type Kind = "matter" | "contact";
export const STATUSES: Status[] = ["proposed", "approved", "rejected"];

export const AMBIGUOUS_FOLDER_NAMES = new Set([
  "misc", "miscellaneous", "other", "others", "general", "correspondence", "archive", "archives", "old", "new",
  "temp", "tmp", "backup", "backups", "scans", "scan", "documents", "docs", "files", "stuff", "unsorted",
  "inbox", "drafts", "final", "pdf", "pdfs", "email", "emails", "attachments", "forms", "notes",
]);

/** Words that mark a folder as a matter/topic/document bucket rather than a person. */
export const NON_PERSON_WORDS = new Set([
  "matter", "matters", "case", "cases", "file", "files", "client", "clients", "project", "projects", "litigation",
  "contract", "contracts", "agreement", "agreements", "claim", "claims", "lawsuit", "estate", "trust", "dispute",
  "appeal", "appeals", "hearing", "hearings", "closing", "review", "folder", "pleadings", "discovery",
  "depositions", "motions", "orders", "order", "general", "tort", "torts", "practice", "group", "zoning", "land",
  "use", "civil", "criminal", "family", "real", "employment", "tax", "labor", "personal", "injury", "municipal",
  "planning", "board", "meeting", "meetings", "minutes", "budget", "finance", "hr", "legal", "law", "court",
  "vendor", "vendors", "purchase", "invoice", "invoices", "reports", "report", "policy", "policies", "licensing",
  "permits", "permit", "ordinance", "ordinances", "resolution", "resolutions", "template", "templates", "intake",
  "closed", "open", "active", "pending", "year", "annual", "monthly", "quarterly", "evidence", "exhibits",
  "exhibit", "research", "memo", "memos", "opinion", "opinions", "settlement", "settlements", "title", "deed",
  "deeds", "lease", "leases", "insurance", "compliance", "audit", "audits", "admin", "administration",
]);
export const COMPANY_SUFFIXES = new Set([
  "llc", "inc", "corp", "corporation", "co", "company", "ltd", "llp", "lp", "pllc", "pc", "plc",
  "association", "assoc", "authority", "district", "county", "city", "town", "village", "department",
]);
const HARD_SUFFIXES = new Set(["llc", "inc", "corp", "ltd", "llp", "lp", "pllc"]);
const NAME_TOKEN = /^[A-Z][a-zA-Z'’-]+\.?$/;

export const MATTER_FIELDS = ["display_name", "reference_number", "department", "practice_area", "tags", "notes"] as const;
export const CONTACT_FIELDS = ["display_name", "contact_type", "first_name", "last_name", "company", "email", "phone", "notes"] as const;
const EMAIL_RE = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;

export class MatterStoreError extends Error {}

export interface MatterRecord {
  id: string; kind: "matter"; status: Status; created_at: string; decided_at: string | null; decided_by: string | null; note: string;
  display_name: string; notes: string; reference_number: string; department: string; practice_area: string; tags: string[];
  primary_contact_id: string | null; linked_contact_ids: string[];
  folder_path: string; file_count: number; stale: boolean; flags: string[]; depth: number; reason: string;
}
export interface ContactRecord {
  id: string; kind: "contact"; status: Status; created_at: string; decided_at: string | null; decided_by: string | null; note: string;
  display_name: string; notes: string; contact_type: "person" | "company"; first_name: string; last_name: string; company: string; email: string; phone: string;
  folder_path: string; file_count: number; stale: boolean; flags: string[]; depth: number; reason: string;
}
export type StoreRecord = MatterRecord | ContactRecord;
export type HistoryEntry = Record<string, unknown> & { at: string; event: string };
export interface StoreData { schema_version: number; records: Record<string, StoreRecord>; history: HistoryEntry[] }

export const normalizeName = (name: string) => (name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** EXACT path, not the normalized one: folders differing only by case/spacing stay two records (flagged name_collision). */
export const recordId = (kind: Kind, folderPath: string) => `mc_${createHash("sha256").update(`${kind}|${folderPath}`, "utf8").digest("hex").slice(0, 16)}`;

function nameFlags(name: string): string[] {
  const flags: string[] = [];
  const norm = normalizeName(name);
  if (!norm) flags.push("empty_name");
  if (AMBIGUOUS_FOLDER_NAMES.has(norm)) flags.push("ambiguous_name");
  if (norm && /^[0-9 ]+$/.test(norm)) flags.push("numeric_only");
  return flags;
}

export interface ContactCandidate { contact_type: "person" | "company"; display_name: string; company?: string; first_name?: string; last_name?: string; reason: string }

/** Propose a contact from a folder NAME only, with the reason it looked like one. null if it doesn't. */
export function contactCandidate(folderName: string): ContactCandidate | null {
  const name = (folderName ?? "").trim();
  const norm = normalizeName(name);
  if (!norm || AMBIGUOUS_FOLDER_NAMES.has(norm) || /\d/.test(name)) return null;
  const tokens = norm.split(" ");
  const last = tokens[tokens.length - 1];
  if (tokens.length >= 2 && COMPANY_SUFFIXES.has(last)) {
    if (tokens.slice(0, -1).some((t) => NON_PERSON_WORDS.has(t)) && !HARD_SUFFIXES.has(last)) return null; // "Zoning Board"
    return { contact_type: "company", display_name: name, company: name, reason: `Folder name ends in '${last.toUpperCase()}', which looks like an organization.` };
  }
  if (tokens.some((t) => NON_PERSON_WORDS.has(t))) return null;
  if (name.includes(",")) {
    const i = name.indexOf(",");
    const lastName = name.slice(0, i).trim();
    const first = name.slice(i + 1).trim();
    if (NAME_TOKEN.test(lastName.split(" ")[0] || "") && first && first.split(/\s+/).every((t) => NAME_TOKEN.test(t))) {
      return { contact_type: "person", display_name: `${first} ${lastName}`, first_name: first.split(/\s+/)[0], last_name: lastName, reason: "Folder name is in 'Last, First' form." };
    }
    return null;
  }
  const parts = name.split(/\s+/);
  if (parts.length >= 2 && parts.length <= 3 && parts.every((t) => NAME_TOKEN.test(t)) && !parts.some((t) => AMBIGUOUS_FOLDER_NAMES.has(normalizeName(t)))) {
    return { contact_type: "person", display_name: name, first_name: parts[0], last_name: parts[parts.length - 1], reason: "Folder name is two or three capitalized words, like a person's name." };
  }
  return null;
}

function cleanField(field: string, value: unknown): unknown {
  if (field === "tags") {
    const list = typeof value === "string" ? value.split(/[;,]/) : value;
    if (!Array.isArray(list)) throw new MatterStoreError("tags must be a list of strings");
    return [...new Set(list.map((t) => String(t).trim()).filter(Boolean))].sort();
  }
  if (typeof value !== "string") throw new MatterStoreError(`${field} must be text`);
  const v = value.trim();
  if (field === "display_name" && !v) throw new MatterStoreError("display_name cannot be empty");
  if (field === "contact_type" && v !== "person" && v !== "company") throw new MatterStoreError("contact_type must be 'person' or 'company'");
  if (field === "email" && v && !EMAIL_RE.test(v)) throw new MatterStoreError("email is not a valid address");
  if (field === "phone" && v) { const d = v.replace(/\D/g, "").length; if (d < 7 || d > 15) throw new MatterStoreError("phone must have 7 to 15 digits"); }
  return v;
}

export class MatterStore {
  data: StoreData;
  private now: () => string;

  /** `snapshot` is a previously saved `toJSON()`. A corrupt or unknown snapshot throws: never load, then overwrite, bad data. */
  constructor(snapshot?: unknown, now: () => string = () => new Date().toISOString()) {
    this.now = now;
    this.data = { schema_version: SCHEMA_VERSION, records: {}, history: [] };
    if (snapshot !== undefined) this.data = validateStoreData(snapshot);
  }

  toJSON(): StoreData { return structuredClone(this.data); }

  records(kind?: Kind, status?: Status): StoreRecord[] {
    return Object.values(this.data.records)
      .filter((r) => (!kind || r.kind === kind) && (!status || r.status === status))
      .sort((a, b) => a.kind.localeCompare(b.kind) || a.folder_path.toLowerCase().localeCompare(b.folder_path.toLowerCase()));
  }
  approved(kind: Kind) { return this.records(kind, "approved"); }
  /** Approved AND active (not stale): what exports may use. Proposed, rejected and stale records never export. */
  exportable(kind: "matter"): MatterRecord[];
  exportable(kind: "contact"): ContactRecord[];
  exportable(kind: Kind): StoreRecord[] { return this.approved(kind).filter((r) => !r.stale); }

  /** Explicitly linked, exportable contacts of a matter, primary first. */
  contactsFor(matterId: string): ContactRecord[] {
    const m = this.data.records[matterId];
    if (!m || m.kind !== "matter") return [];
    const out: ContactRecord[] = [];
    for (const cid of m.linked_contact_ids) {
      const c = this.data.records[cid];
      if (c && c.kind === "contact" && c.status === "approved" && !c.stale) out.push(c);
    }
    return out.sort((a, b) => Number(a.id !== m.primary_contact_id) - Number(b.id !== m.primary_contact_id) || a.display_name.toLowerCase().localeCompare(b.display_name.toLowerCase()));
  }

  history(id?: string): HistoryEntry[] {
    return this.data.history.filter((h) => !id || h.id === id || h.matter_id === id || h.contact_id === id);
  }

  summary() {
    const s = { matter: { proposed: 0, approved: 0, rejected: 0 }, contact: { proposed: 0, approved: 0, rejected: 0 }, stale: 0, approved_stale: 0 };
    for (const r of Object.values(this.data.records)) {
      s[r.kind][r.status]++;
      if (r.stale) { s.stale++; if (r.status === "approved") s.approved_stale++; }
    }
    return s;
  }

  /** Derive folder proposals from manifest rows ({source_relative_path}) at a bounded depth. Idempotent. */
  proposeFromManifest(rows: { source_relative_path?: string }[], depth = 2) {
    if (!Number.isInteger(depth) || depth < 1 || depth > MAX_DEPTH) throw new MatterStoreError(`depth must be an integer from 1 to ${MAX_DEPTH}`);
    const counts = new Map<string, number>();
    for (const row of rows) {
      const rel = (row.source_relative_path ?? "").trim().replace(/\\/g, "/");
      const parts = rel.split("/").filter(Boolean).slice(0, -1); // folders only, drop the filename
      if (!parts.length || parts.some((p) => p === "." || p === "..")) continue;
      for (let level = 1; level <= Math.min(depth, parts.length); level++) {
        const p = parts.slice(0, level).join("/");
        counts.set(p, (counts.get(p) ?? 0) + 1);
      }
    }
    const byName = new Map<string, Set<string>>();
    const byNormPath = new Map<string, Set<string>>();
    for (const p of counts.keys()) {
      const leaf = p.slice(p.lastIndexOf("/") + 1);
      const n1 = normalizeName(leaf);
      const n2 = p.split("/").map(normalizeName).join("/");
      byName.set(n1, (byName.get(n1) ?? new Set()).add(p));
      byNormPath.set(n2, (byNormPath.get(n2) ?? new Set()).add(p));
    }
    const at = this.now();
    const seen = new Set<string>();
    const added = { matter: 0, contact: 0 };

    const upsert = (kind: Kind, path: string, extra: { display_name: string; flags: string[]; depth: number; reason: string; cand?: ContactCandidate }) => {
      const id = recordId(kind, path);
      seen.add(id);
      const technical = { folder_path: path, file_count: counts.get(path) ?? 0, stale: false, flags: extra.flags, depth: extra.depth, reason: extra.reason };
      const existing = this.data.records[id];
      if (existing) { Object.assign(existing, technical); return; } // ONLY technical facts; name, metadata, links, status stay
      const base = { id, status: "proposed" as Status, created_at: at, decided_at: null, decided_by: null, note: "", display_name: extra.display_name, notes: "" };
      if (kind === "matter") {
        this.data.records[id] = { ...base, kind: "matter", reference_number: "", department: "", practice_area: "", tags: [], primary_contact_id: null, linked_contact_ids: [], ...technical };
      } else {
        const c = extra.cand!;
        this.data.records[id] = { ...base, kind: "contact", contact_type: c.contact_type, first_name: c.first_name ?? "", last_name: c.last_name ?? "", company: c.company ?? "", email: "", phone: "", ...technical };
      }
      added[kind]++;
    };

    for (const path of [...counts.keys()].sort()) {
      const leaf = path.slice(path.lastIndexOf("/") + 1);
      const flags = nameFlags(leaf);
      if ((byName.get(normalizeName(leaf))?.size ?? 0) > 1) flags.push("duplicate_folder_name");
      if ((byNormPath.get(path.split("/").map(normalizeName).join("/"))?.size ?? 0) > 1) flags.push("name_collision");
      const d = path.split("/").length;
      upsert("matter", path, { display_name: leaf, flags: [...new Set(flags)].sort(), depth: d, reason: `Folder '${path}' holds ${counts.get(path)} file(s).` });
      const cand = contactCandidate(leaf);
      if (cand) upsert("contact", path, { display_name: cand.display_name, flags: (byName.get(normalizeName(leaf))?.size ?? 0) > 1 ? ["duplicate_candidate"] : [], depth: d, reason: cand.reason, cand });
    }
    for (const [id, rec] of Object.entries(this.data.records)) if (!seen.has(id)) rec.stale = true; // keep the record and any decision
    return { added, total: Object.keys(this.data.records).length, summary: this.summary() };
  }

  decide(id: string, status: Status, actor = "", note = "") {
    if (!STATUSES.includes(status)) throw new MatterStoreError(`status must be one of ${JSON.stringify(STATUSES)}`);
    const rec = this.rec(id);
    const previous = rec.status;
    rec.status = status;
    rec.note = note || rec.note || "";
    rec.decided_at = status === "proposed" ? null : this.now();
    rec.decided_by = status === "proposed" ? null : actor || null;
    this.data.history.push({ at: this.now(), event: "decision", id, from: previous, to: status, by: actor || null, note: note || null });
    return rec;
  }

  rename(id: string, displayName: string, actor = "") { return this.updateFields(id, { display_name: displayName }, actor); }

  /** Edit structured, provider-neutral fields. Unknown fields are refused; every change is audited with before/after. */
  updateFields(id: string, fields: Record<string, unknown>, actor = "") {
    const rec = this.rec(id);
    const allowed: readonly string[] = rec.kind === "matter" ? MATTER_FIELDS : CONTACT_FIELDS;
    const unknown = Object.keys(fields).filter((f) => !allowed.includes(f)).sort();
    if (unknown.length) throw new MatterStoreError(`cannot edit ${JSON.stringify(unknown)} on a ${rec.kind} (allowed: ${JSON.stringify(allowed)})`);
    const cleaned: Record<string, unknown> = {};
    for (const [f, v] of Object.entries(fields)) cleaned[f] = cleanField(f, v);
    const target = rec as unknown as Record<string, unknown>;
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const [f, v] of Object.entries(cleaned)) if (JSON.stringify(target[f]) !== JSON.stringify(v)) changes[f] = { from: target[f], to: v };
    if (Object.keys(changes).length) {
      for (const [f, c] of Object.entries(changes)) target[f] = c.to;
      this.data.history.push({ at: this.now(), event: "edit", id, changes, by: actor || null });
    }
    return rec;
  }

  private rec(id: string): StoreRecord {
    const r = this.data.records[id];
    if (!r) throw new MatterStoreError(`unknown record '${id}'`);
    return r;
  }

  private pair(matterId: string, contactId: string): [MatterRecord, ContactRecord] {
    const m = this.data.records[matterId];
    const c = this.data.records[contactId];
    if (!m || m.kind !== "matter") throw new MatterStoreError(`'${matterId}' is not a matter record`);
    if (!c || c.kind !== "contact") throw new MatterStoreError(`'${contactId}' is not a contact record`);
    return [m, c];
  }

  link(matterId: string, contactId: string, primary = false, actor = "") {
    const [m] = this.pair(matterId, contactId);
    const wasLinked = m.linked_contact_ids.includes(contactId);
    const wasPrimary = m.primary_contact_id === contactId;
    if (!wasLinked) m.linked_contact_ids.push(contactId);
    if (primary) m.primary_contact_id = contactId;
    if (!wasLinked || (primary && !wasPrimary)) this.data.history.push({ at: this.now(), event: "link", matter_id: matterId, contact_id: contactId, primary, by: actor || null });
    return m;
  }

  unlink(matterId: string, contactId: string, actor = "") {
    const [m] = this.pair(matterId, contactId);
    const i = m.linked_contact_ids.indexOf(contactId);
    if (i >= 0) {
      m.linked_contact_ids.splice(i, 1);
      if (m.primary_contact_id === contactId) m.primary_contact_id = null;
      this.data.history.push({ at: this.now(), event: "unlink", matter_id: matterId, contact_id: contactId, by: actor || null });
    }
    return m;
  }
}

/** Throws MatterStoreError for anything that is not a well-formed store: no partial or guessed data. */
export function validateStoreData(raw: unknown): StoreData {
  const bad = (why: string): never => { throw new MatterStoreError(`matter/contact store has an unknown or corrupt format (${why}); refusing to use it`); };
  if (!raw || typeof raw !== "object") return bad("not an object");
  const d = raw as Partial<StoreData>;
  if (d.schema_version !== SCHEMA_VERSION) bad("schema_version");
  if (!d.records || typeof d.records !== "object" || Array.isArray(d.records) || !Array.isArray(d.history)) bad("missing sections");
  for (const [id, r] of Object.entries(d.records!)) {
    if (!r || r.id !== id || (r.kind !== "matter" && r.kind !== "contact") || !STATUSES.includes(r.status) || typeof r.display_name !== "string" || !r.display_name || typeof r.folder_path !== "string" || typeof r.stale !== "boolean" || !Array.isArray(r.flags)) bad(`record ${id}`);
    if (r.kind === "matter") {
      if (!Array.isArray(r.linked_contact_ids) || !Array.isArray(r.tags)) bad(`matter ${id}`);
      for (const cid of r.linked_contact_ids) if (d.records![cid]?.kind !== "contact") bad(`matter ${id} links a missing contact`);
      if (r.primary_contact_id !== null && !r.linked_contact_ids.includes(r.primary_contact_id)) bad(`matter ${id} primary is not linked`);
    } else if (r.contact_type !== "person" && r.contact_type !== "company") bad(`contact ${id}`);
  }
  return structuredClone(d) as StoreData;
}
