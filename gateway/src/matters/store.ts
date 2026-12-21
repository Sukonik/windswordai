// Matter and contact store (ported from BBAI's matter_store.py, from the handoff spec).
// Rules: proposals start "proposed" and only a human action moves them to "approved"/"rejected";
// ids come from the exact source path; only approved, non-stale records are exportable;
// every change is audited. Pure in-memory logic: persistence is a snapshot the caller stores.
import { createHash } from "node:crypto";

export type ReviewStatus = "proposed" | "approved" | "rejected";
export type ContactKind = "person" | "organization";

export interface Contact {
  id: string;
  name: string;
  kind: ContactKind;
  email?: string;
  phone?: string;
  status: ReviewStatus;
  stale: boolean;
  sourcePath: string;
  /** Other records whose exact source paths differ only by case/spacing: kept separate and flagged. */
  lookalikeOf?: string[];
}

export interface MatterLink { contactId: string; role?: string; primary: boolean }

export interface Matter {
  id: string;
  name: string;
  status: ReviewStatus;
  stale: boolean;
  sourcePath: string;
  links: MatterLink[];
  lookalikeOf?: string[];
}

export interface AuditEntry { ts: string; actor: string; action: string; kind: "contact" | "matter"; id: string }

export interface StoreSnapshot {
  version: 1;
  contacts: Record<string, Contact>;
  matters: Record<string, Matter>;
  audit: AuditEntry[];
}

export class MatterStoreError extends Error {}

/** Words that mean a folder name is not a person. Conservative: when in doubt it is an organization, never guessed as a person. */
export const NON_PERSON_WORDS = new Set([
  "inc", "llc", "llp", "ltd", "corp", "co", "company", "city", "county", "town", "village", "state", "department", "dept", "office", "board",
  "committee", "commission", "authority", "district", "bank", "group", "associates", "partners", "services", "trust", "foundation", "association",
  "council", "court", "school", "university", "hospital", "church", "agency", "bureau", "of", "the", "and",
]);

export function looksLikePerson(name: string): boolean {
  const words = name.trim().split(/[\s,]+/).filter(Boolean);
  if (words.length < 2 || words.length > 4) return false;
  if (words.some((w) => NON_PERSON_WORDS.has(w.toLowerCase().replace(/[.]/g, "")))) return false;
  return words.every((w) => /^[\p{L}][\p{L}'.-]*$/u.test(w));
}

const idFor = (prefix: string, sourcePath: string) => `${prefix}_${createHash("sha256").update(sourcePath).digest("hex").slice(0, 16)}`;
const lookalikeKey = (p: string) => p.toLowerCase().replace(/\s+/g, "");
const emptySnapshot = (): StoreSnapshot => ({ version: 1, contacts: {}, matters: {}, audit: [] });

export class MatterStore {
  private data: StoreSnapshot;
  private clock: () => Date;

  constructor(snapshot?: unknown, clock: () => Date = () => new Date()) {
    this.clock = clock;
    this.data = snapshot === undefined ? emptySnapshot() : validateSnapshot(snapshot);
  }

  snapshot(): StoreSnapshot {
    return structuredClone(this.data);
  }

  private log(actor: string, action: string, kind: "contact" | "matter", id: string) {
    this.data.audit.push({ ts: this.clock().toISOString(), actor, action, kind, id });
  }

  /** Records whose exact paths differ only by case or spacing stay separate (distinct ids) but are flagged on both sides. */
  private flagLookalikes(kind: "contact" | "matter") {
    const table = kind === "contact" ? this.data.contacts : this.data.matters;
    const groups = new Map<string, string[]>();
    for (const r of Object.values(table)) {
      const key = lookalikeKey(r.sourcePath);
      groups.set(key, [...(groups.get(key) ?? []), r.id]);
    }
    for (const r of Object.values(table)) {
      const others = (groups.get(lookalikeKey(r.sourcePath)) ?? []).filter((id) => id !== r.id);
      if (others.length) r.lookalikeOf = others; else delete r.lookalikeOf;
    }
  }

  /** Analyze never approves: new records are always "proposed". Re-proposing the same path changes nothing. */
  proposeContact(input: { sourcePath: string; name: string; kind?: ContactKind; email?: string; phone?: string }, actor = "analyze"): Contact {
    const id = idFor("con", input.sourcePath);
    const existing = this.data.contacts[id];
    if (existing) { existing.stale = false; return structuredClone(existing); }
    const kind = input.kind ?? (looksLikePerson(input.name) ? "person" : "organization");
    const contact: Contact = { id, name: input.name.trim(), kind, status: "proposed", stale: false, sourcePath: input.sourcePath, ...(input.email ? { email: input.email.trim() } : {}), ...(input.phone ? { phone: input.phone.trim() } : {}) };
    this.data.contacts[id] = contact;
    this.flagLookalikes("contact");
    this.log(actor, "proposed", "contact", id);
    return structuredClone(this.data.contacts[id]);
  }

  proposeMatter(input: { sourcePath: string; name: string }, actor = "analyze"): Matter {
    const id = idFor("mat", input.sourcePath);
    const existing = this.data.matters[id];
    if (existing) { existing.stale = false; return structuredClone(existing); }
    this.data.matters[id] = { id, name: input.name.trim(), status: "proposed", stale: false, sourcePath: input.sourcePath, links: [] };
    this.flagLookalikes("matter");
    this.log(actor, "proposed", "matter", id);
    return structuredClone(this.data.matters[id]);
  }

  private contact(id: string) { const c = this.data.contacts[id]; if (!c) throw new MatterStoreError(`Unknown contact ${id}.`); return c; }
  private matter(id: string) { const m = this.data.matters[id]; if (!m) throw new MatterStoreError(`Unknown matter ${id}.`); return m; }

  /** Human decisions. `actor` must name a person: the analyzer may not approve. */
  decide(kind: "contact" | "matter", id: string, decision: "approved" | "rejected", actor: string) {
    if (!actor || actor === "analyze") throw new MatterStoreError("Approval needs a named human reviewer.");
    (kind === "contact" ? this.contact(id) : this.matter(id)).status = decision;
    this.log(actor, decision, kind, id);
  }

  rename(kind: "contact" | "matter", id: string, name: string, actor: string) {
    const trimmed = name.trim();
    if (!trimmed) throw new MatterStoreError("A name is required.");
    (kind === "contact" ? this.contact(id) : this.matter(id)).name = trimmed;
    this.log(actor, "renamed", kind, id);
  }

  editContact(id: string, fields: { email?: string; phone?: string; kind?: ContactKind }, actor: string) {
    const c = this.contact(id);
    if (fields.email !== undefined) { if (fields.email) c.email = fields.email.trim(); else delete c.email; }
    if (fields.phone !== undefined) { if (fields.phone) c.phone = fields.phone.trim(); else delete c.phone; }
    if (fields.kind) c.kind = fields.kind;
    this.log(actor, "edited", "contact", id);
  }

  /** Explicit link between a contact and a matter. At most one primary per matter. */
  link(matterId: string, contactId: string, opts: { role?: string; primary?: boolean }, actor: string) {
    const m = this.matter(matterId);
    this.contact(contactId);
    m.links = m.links.filter((l) => l.contactId !== contactId);
    if (opts.primary) m.links = m.links.map((l) => ({ ...l, primary: false }));
    m.links.push({ contactId, ...(opts.role ? { role: opts.role } : {}), primary: Boolean(opts.primary) });
    this.log(actor, "linked", "matter", matterId);
  }

  unlink(matterId: string, contactId: string, actor: string) {
    const m = this.matter(matterId);
    m.links = m.links.filter((l) => l.contactId !== contactId);
    this.log(actor, "unlinked", "matter", matterId);
  }

  setPrimary(matterId: string, contactId: string, actor: string) {
    const m = this.matter(matterId);
    if (!m.links.some((l) => l.contactId === contactId)) throw new MatterStoreError("Link the contact to the matter first.");
    m.links = m.links.map((l) => ({ ...l, primary: l.contactId === contactId }));
    this.log(actor, "primary_set", "matter", matterId);
  }

  /** Records whose source folder disappeared are marked stale and drop out of exports until seen again. */
  markStale(kind: "contact" | "matter", id: string, stale: boolean, actor = "analyze") {
    (kind === "contact" ? this.contact(id) : this.matter(id)).stale = stale;
    this.log(actor, stale ? "marked_stale" : "marked_current", kind, id);
  }

  /** Only approved, non-stale records. */
  exportable(): { contacts: Contact[]; matters: Matter[] } {
    const ok = <T extends { status: ReviewStatus; stale: boolean }>(r: T) => r.status === "approved" && !r.stale;
    return { contacts: Object.values(this.data.contacts).filter(ok).map((c) => structuredClone(c)), matters: Object.values(this.data.matters).filter(ok).map((m) => structuredClone(m)) };
  }
}

const STATUSES = new Set(["proposed", "approved", "rejected"]);

/** A corrupt snapshot throws: we never load, and later export, partial data. */
export function validateSnapshot(raw: unknown): StoreSnapshot {
  const bad = (why: string): never => { throw new MatterStoreError(`Matter store is corrupt: ${why}.`); };
  if (!raw || typeof raw !== "object") return bad("not an object");
  const s = raw as Partial<StoreSnapshot>;
  if (s.version !== 1) bad("unsupported version");
  if (!s.contacts || typeof s.contacts !== "object" || !s.matters || typeof s.matters !== "object" || !Array.isArray(s.audit)) bad("missing sections");
  for (const [id, c] of Object.entries(s.contacts ?? {})) {
    if (c.id !== id || typeof c.name !== "string" || !c.name || typeof c.sourcePath !== "string" || !STATUSES.has(c.status) || typeof c.stale !== "boolean" || (c.kind !== "person" && c.kind !== "organization")) bad(`contact ${id}`);
  }
  for (const [id, m] of Object.entries(s.matters ?? {})) {
    if (m.id !== id || typeof m.name !== "string" || !m.name || typeof m.sourcePath !== "string" || !STATUSES.has(m.status) || typeof m.stale !== "boolean" || !Array.isArray(m.links)) bad(`matter ${id}`);
    for (const l of m.links) if (typeof l.contactId !== "string" || !(l.contactId in (s.contacts ?? {})) || typeof l.primary !== "boolean") bad(`matter ${id} has a link to a missing contact`);
    if (m.links.filter((l) => l.primary).length > 1) bad(`matter ${id} has more than one primary contact`);
  }
  return structuredClone(s) as StoreSnapshot;
}
