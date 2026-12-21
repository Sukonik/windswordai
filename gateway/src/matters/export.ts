// Platform-ready Matters/Contacts exports: a TypeScript port of BlackBowAI's backend/platform_exports.py
// (blackbowai9 @ e07ac6d). Same rules:
//   * Reads ONLY approved, non-stale store records (MatterStore.exportable()).
//   * A matter's client comes ONLY from an explicit link: the primary contact, or the sole linked
//     exportable contact. Several links and no primary => review note. No client => review. Never guessed.
//   * Clio's 14 Matters and 31 Contacts column headers are reproduced verbatim from BBAI (never reordered).
//   * Validation catches shifted values (e.g. a street address in an email column) rather than reproducing them.
//   * A corrupt store raises PlatformExportError: no partial export. Never an empty file that looks real.
// New for WindSwordAI: JSON is the primary format (versioned schema, stable ids, idempotency key, validation
// before writing). CSV and Excel are views of the same canonical rows.
import { createHash } from "node:crypto";
import { MatterStore, MatterStoreError, type ContactRecord, type MatterRecord } from "./store.ts";
import { toXlsx, type Table } from "./xlsx.ts";

export class PlatformExportError extends Error {}

// ---------- validation primitives ----------
export const US_STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" "));
const EMAIL_RE = /^[^@\s,]+@[^@\s,]+\.[^@\s,]{2,}$/;
const POSTAL_RE = /^\d{5}(-\d{4})?$/;
const ADDRESS_HINT_RE = /\d+\s+\S+.*\b(st|street|ave|avenue|dr|drive|rd|road|blvd|boulevard|ln|lane|way|ct|court|pl|place|cir|circle)\b\.?/i;

/** true / false, or null for a blank (optional) value: blank is not itself an error. */
export const isValidEmail = (v: string) => { const s = (v ?? "").trim(); return s ? EMAIL_RE.test(s) && !ADDRESS_HINT_RE.test(s) : null; };
export const isValidPhone = (v: string) => { const s = (v ?? "").trim(); if (!s) return null; const d = s.replace(/\D/g, "").length; return d >= 7 && d <= 15 && !ADDRESS_HINT_RE.test(s); };
export const isValidState = (v: string) => { const s = (v ?? "").trim().toUpperCase(); return s ? US_STATES.has(s) : null; };
export const isValidPostal = (v: string) => { const s = (v ?? "").trim(); return s ? POSTAL_RE.test(s) : null; };
export const looksLikeAddressInWrongField = (v: string) => ADDRESS_HINT_RE.test((v ?? "").trim());

export type Row = Record<string, string | number | boolean | null | undefined>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function classifyPersonVsCompany(first: string, last: string, company: string): "person" | "company" | "ambiguous" | "unknown" {
  const person = Boolean((first ?? "").trim() || (last ?? "").trim());
  const comp = Boolean((company ?? "").trim());
  if (person && comp) return "ambiguous";
  if (comp) return "company";
  return person ? "person" : "unknown";
}

const nkey = (...parts: unknown[]) => parts.map((p) => str(p).trim().toLowerCase()).join("|");

/** Keeps the first occurrence. People key on first+last+company; company-only rows on company alone. */
export function dedupeContacts(contacts: Row[]) {
  const seen = new Map<string, Row>();
  const kept: Row[] = [];
  const duplicates: { contact: Row; duplicate_of: Row; kind: "company" | "person" }[] = [];
  for (const c of contacts) {
    const kind = classifyPersonVsCompany(str(c.first_name), str(c.last_name), str(c.company)) === "company" ? "company" : "person";
    const key = kind === "company" ? `company:${nkey(c.company)}` : `person:${nkey(c.first_name, c.last_name, c.company)}`;
    const hit = seen.get(key);
    if (hit) { duplicates.push({ contact: c, duplicate_of: hit, kind }); continue; }
    seen.set(key, c);
    kept.push(c);
  }
  return { kept, duplicates };
}

export function validateContactRow(c: Row): string[] {
  const issues: string[] = [];
  const kind = classifyPersonVsCompany(str(c.first_name), str(c.last_name), str(c.company));
  if (kind === "unknown") issues.push("No person name or company name -- cannot classify as a Contact.");
  if (kind === "ambiguous") issues.push("Both a person name and a company name are present -- confirm which this Contact represents.");
  for (const f of ["email_address", "email_2_address", "email_3_address"]) if (isValidEmail(str(c[f])) === false) issues.push(`'${f}' does not look like a valid email address: '${str(c[f])}'`);
  for (const f of ["primary_phone", "business_fax", "other_phone", "home_phone", "home_fax", "other_fax", "mobile_phone"]) if (isValidPhone(str(c[f])) === false) issues.push(`'${f}' does not look like a valid phone number: '${str(c[f])}'`);
  for (const p of ["business", "home", "other"]) {
    if (isValidState(str(c[`${p}_state`])) === false) issues.push(`'${p}_state' is not a recognized US state abbreviation: '${str(c[`${p}_state`])}'`);
    if (isValidPostal(str(c[`${p}_postal_code`])) === false) issues.push(`'${p}_postal_code' does not look like a valid postal code: '${str(c[`${p}_postal_code`])}'`);
  }
  return issues;
}

// ---------- column schemas (Clio's reproduced VERBATIM from BBAI; never reorder or rename) ----------
export const CLIO_MATTERS_COLUMNS = ["status", "location", "client_reference", "description", "open_date", "close_date", "pending_date", "custom_number", "note", "client_first_name", "client_last_name", "client_company_name", "responsible_attorney", "practice_area"];
export const CLIO_CONTACTS_COLUMNS = ["title", "job_title", "first_name", "last_name", "company", "web_page", "business_street", "business_city", "business_state", "business_postal_code", "home_street", "home_city", "home_state", "home_postal_code", "other_street", "other_city", "other_state", "other_postal_code", "other_phone_2", "email_address", "email_2_address", "email_3_address", "primary_phone", "business_fax", "other_phone", "home_phone", "home_fax", "other_fax", "mobile_phone", "pager", "notes"];
const LAWCUS_MATTERS = ["Matter Name", "Workflow Name", "Stage Name", "Number", "Open Date", "Practice Area", "Case Description", "Matter Closed", "Closed Date", "Due Date", "Client Name"];
const LAWCUS_CONTACTS = ["First Name", "Last Name", "Company Name", "Email", "Phone", "Notes"];
const FILEVINE_PROJECTS = ["Project Name", "Client Name", "Practice Area", "Status", "Open Date", "Description", "Notes"];
const FILEVINE_CONTACTS = ["First Name", "Last Name", "Company", "Email", "Phone", "Notes"];
const IMANAGE_WORKSPACE = ["Client ID", "Client Name", "Matter ID", "Matter Name", "Description", "Category", "Subcategory", "Matter Tags", "Responsible Attorney", "Status", "Open Date", "Source Path", "Proposed Workspace Path"];
const IMANAGE_CLIENTS = ["Client ID", "Client Name", "Company", "Email", "Phone", "Notes"];
const GENERIC_MATTERS = ["matter_reference", "description", "status", "category", "subcategory", "matter_tags", "department", "open_date", "source_folder"];
const GENERIC_CONTACTS = ["first_name", "last_name", "company", "email", "phone", "notes"];

export interface Platform { display_name: string; short_name: string; matters_filename_term: string; contacts_filename_term: string; matters_columns: string[]; contacts_columns: string[]; matters_import_ready: boolean; contacts_import_ready: boolean; guidance_url: string; import_order_note: string; matters_staging_label?: string; contacts_staging_label?: string }
export const PLATFORMS: Record<string, Platform> = {
  clio_manage: { display_name: "Clio Manage", short_name: "Clio", matters_filename_term: "Matters", contacts_filename_term: "Contacts", matters_columns: CLIO_MATTERS_COLUMNS, contacts_columns: CLIO_CONTACTS_COLUMNS, matters_import_ready: true, contacts_import_ready: true, guidance_url: "https://help.clio.com/hc/en-us/articles/9228623050139", import_order_note: "Clio's own migration guidance recommends importing Contacts before Matters." },
  lawcus: { display_name: "Lawcus", short_name: "Lawcus", matters_filename_term: "Matters", contacts_filename_term: "Contacts", matters_columns: LAWCUS_MATTERS, contacts_columns: LAWCUS_CONTACTS, matters_import_ready: true, contacts_import_ready: false, guidance_url: "https://support.lawcus.com/en/articles/5010151-how-to-import-matters-into-lawcus", import_order_note: "Lawcus notes Contacts may be imported first to improve client association.", contacts_staging_label: "Lawcus Contacts Review File" },
  filevine: { display_name: "Filevine", short_name: "Filevine", matters_filename_term: "Projects", contacts_filename_term: "Contacts", matters_columns: FILEVINE_PROJECTS, contacts_columns: FILEVINE_CONTACTS, matters_import_ready: false, contacts_import_ready: false, guidance_url: "https://support.filevine.com/hc/en-us/articles/4402360531725-Migration-Data-Basics", import_order_note: "Filevine's own guidance: Contacts completed first, Projects second, using the spreadsheet supplied by your Filevine Implementation Consultant.", matters_staging_label: "Filevine migration staging file. Confirm against the spreadsheet supplied by your Filevine Implementation Consultant before importing.", contacts_staging_label: "Filevine migration staging file. Confirm against the spreadsheet supplied by your Filevine Implementation Consultant before importing." },
  imanage_work: { display_name: "iManage Work", short_name: "iManage", matters_filename_term: "Workspaces", contacts_filename_term: "Clients", matters_columns: IMANAGE_WORKSPACE, contacts_columns: IMANAGE_CLIENTS, matters_import_ready: false, contacts_import_ready: false, guidance_url: "https://docs.imanage.com/whats-new-in-imanage-work-2021-02.html", import_order_note: "iManage is document/workspace-centered -- no single universal Contacts/Matters import template is published. Treat this as a migration staging file subject to your organization's configured metadata.", matters_staging_label: "iManage migration staging file -- subject to your organization's configured classes/subclasses and migration process.", contacts_staging_label: "iManage migration staging file -- subject to your organization's configured classes/subclasses and migration process." },
  generic_export: { display_name: "Generic Export", short_name: "Generic", matters_filename_term: "Matters", contacts_filename_term: "Contacts", matters_columns: GENERIC_MATTERS, contacts_columns: GENERIC_CONTACTS, matters_import_ready: false, contacts_import_ready: false, guidance_url: "", import_order_note: "A plain, platform-neutral CSV -- not tied to any specific platform's import template.", matters_staging_label: "Generic export -- not a specific platform's import template.", contacts_staging_label: "Generic export -- not a specific platform's import template." },
};

const fullName = (a: unknown, b: unknown) => [str(a).trim(), str(b).trim()].filter(Boolean).join(" ");
const matterClientName = (m: Row) => str(m.client_company_name) || fullName(m.client_first_name, m.client_last_name);
const toMMDDYYYY = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? ""); return m ? `${m[2]}/${m[3]}/${m[1]}` : iso ?? ""; };
const pick = (row: Row, cols: string[]): Row => Object.fromEntries(cols.map((c) => [c, str(row[c])]));

/** Canonical (Clio-shaped) matter row -> the platform's own column names. */
export function mapMatterRow(m: Row, platform: string): Row {
  if (platform === "clio_manage") return pick(m, CLIO_MATTERS_COLUMNS);
  const client = matterClientName(m);
  switch (platform) {
    case "lawcus": return { "Matter Name": str(m.description), "Workflow Name": "", "Stage Name": "", Number: str(m.custom_number), "Open Date": toMMDDYYYY(str(m.open_date)), "Practice Area": str(m.practice_area), "Case Description": str(m.description), "Matter Closed": m.status === "Closed" ? "TRUE" : "FALSE", "Closed Date": toMMDDYYYY(str(m.close_date)), "Due Date": "", "Client Name": client };
    case "filevine": return { "Project Name": str(m.description), "Client Name": client, "Practice Area": str(m.practice_area), Status: str(m.status), "Open Date": str(m.open_date), Description: str(m.description), Notes: str(m.note) };
    case "imanage_work": return { "Client ID": "", "Client Name": client, "Matter ID": str(m.matter_id), "Matter Name": str(m.description), Description: str(m.description), Category: str(m.practice_area), Subcategory: str(m.subcategories_display), "Matter Tags": str(m.matter_tags_display), "Responsible Attorney": str(m.responsible_attorney), Status: str(m.status), "Open Date": str(m.open_date), "Source Path": str(m.source_folder), "Proposed Workspace Path": m.practice_area ? `${str(m.practice_area)}\\${str(m.description)}` : "" };
    case "generic_export": return { matter_reference: str(m.client_reference), description: str(m.description), status: str(m.status), category: str(m.practice_area), subcategory: str(m.subcategories_display), matter_tags: str(m.matter_tags_display), department: str(m.location), open_date: str(m.open_date), source_folder: str(m.source_folder) };
    default: return {};
  }
}

export function mapContactRow(c: Row, platform: string): Row {
  if (platform === "clio_manage") return pick(c, CLIO_CONTACTS_COLUMNS);
  const [company, email, phone, notes] = [str(c.company), str(c.email_address), str(c.primary_phone), str(c.notes)];
  switch (platform) {
    case "lawcus": return { "First Name": str(c.first_name), "Last Name": str(c.last_name), "Company Name": company, Email: email, Phone: phone, Notes: notes };
    case "filevine": return { "First Name": str(c.first_name), "Last Name": str(c.last_name), Company: company, Email: email, Phone: phone, Notes: notes };
    case "imanage_work": return { "Client ID": "", "Client Name": fullName(c.first_name, c.last_name) || company, Company: company, Email: email, Phone: phone, Notes: notes };
    case "generic_export": return { first_name: str(c.first_name), last_name: str(c.last_name), company, email, phone, notes };
    default: return {};
  }
}
export const mapRow = (row: Row, kind: "matters" | "contacts", platform: string) => (kind === "matters" ? mapMatterRow(row, platform) : mapContactRow(row, platform));

// ---------- rows from the approved store ----------
function contactExportRow(c: ContactRecord): Row {
  let first: string, last: string, company: string;
  if (c.contact_type === "company") { first = ""; last = ""; company = c.company || c.display_name; }
  else {
    first = c.first_name; last = c.last_name; company = c.company;
    if (!(first || last)) { const parts = (c.display_name || "").split(/\s+/).filter(Boolean); [first, last] = parts.length > 1 ? [parts[0], parts.slice(1).join(" ")] : ["", c.display_name]; }
  }
  return { first_name: first, last_name: last, company, email_address: c.email, primary_phone: c.phone, notes: c.notes, _store_id: c.id };
}

export function contactsFromStore(store: MatterStore): Row[] { return store.exportable("contact").map(contactExportRow); }

export function mattersFromStore(store: MatterStore): Row[] {
  return store.exportable("matter").map((m: MatterRecord) => {
    const linked = store.contactsFor(m.id);
    let client: ContactRecord | undefined;
    let note = "";
    const primary = linked.find((c) => c.id === m.primary_contact_id);
    if (primary) client = primary;
    else if (linked.length === 1) client = linked[0];
    else if (linked.length > 1) note = "Several Contacts are linked to this Matter but none is marked primary -- choose the client.";
    const cr = client ? contactExportRow(client) : {};
    const noteParts = [`Source folder: ${m.folder_path}`];
    if (m.tags.length) noteParts.push(`Tags: ${m.tags.join(", ")}`);
    if (m.notes) noteParts.push(m.notes);
    return {
      matter_id: m.reference_number || m.id, status: "Open", location: m.department, client_reference: m.reference_number, description: m.display_name,
      open_date: "", close_date: "", pending_date: "", custom_number: m.reference_number, note: noteParts.join(" | "),
      client_first_name: str(cr.first_name), client_last_name: str(cr.last_name),
      client_company_name: client && !(cr.first_name || cr.last_name) ? str(cr.company) : "",
      responsible_attorney: "", practice_area: m.practice_area, file_count: m.file_count, has_client: Boolean(client),
      subcategories_display: "", matter_tags_display: m.tags.join(", "), source_folder: m.folder_path, review_note: note, _store_id: m.id, _client_store_id: client?.id ?? "",
    } as Row;
  });
}

export function storeCounts(store: MatterStore) {
  const s = store.summary();
  const matters = store.exportable("matter");
  return {
    approved_matters: matters.length, approved_contacts: store.exportable("contact").length,
    proposed_matters: s.matter.proposed, proposed_contacts: s.contact.proposed, stale_records: s.stale, approved_stale_records: s.approved_stale,
    matters_without_client: matters.filter((m) => { const l = store.contactsFor(m.id); return !l.some((c) => c.id === m.primary_contact_id) && l.length !== 1; }).length,
  };
}

// ---------- data-quality pass (shared by every platform/format) ----------
export interface Quality { rows: Row[]; ready: Row[]; review: Row[]; excluded: Row[]; issues_by_row: string[][]; duplicates: { contact: Row; duplicate_of: Row; kind: string }[] }

export function runDataQualityPass(input: Row[], kind: "matters" | "contacts"): Quality {
  let rows = input.filter((r) => Object.values(r).some((v) => str(v).trim()));
  let duplicates: Quality["duplicates"] = [];
  if (kind === "contacts") ({ kept: rows, duplicates } = dedupeContacts(rows));
  const ready: Row[] = [], review: Row[] = [], excluded: Row[] = [], issues_by_row: string[][] = [];
  for (const r of rows) {
    const issues = kind === "contacts" ? validateContactRow(r) : [];
    if (kind === "matters") {
      if (!(r.client_first_name || r.client_last_name || r.client_company_name)) issues.push("Matter has no confirmed client -- client_first_name/last_name/client_company_name are blank.");
      if (r.review_note) issues.push(str(r.review_note));
      if (!r.description) issues.push("Matter is missing a description.");
    }
    issues_by_row.push(issues);
    if (issues.length && kind === "contacts" && issues.some((i) => i.includes("cannot classify"))) excluded.push(r);
    else if (issues.length) review.push(r);
    else ready.push(r);
  }
  return { rows, ready, review, excluded, issues_by_row, duplicates };
}

export function overallStatus(kind: "matters" | "contacts", q: Quality) {
  if (!q.rows.length) return kind === "matters" ? "No eligible Matters" : "No confirmed Contacts";
  if (q.excluded.length || q.review.length) return q.ready.length ? "Review recommended" : "Missing required data";
  return "Ready to export";
}

// ---------- rendering ----------
export function buildFilename(platform: string, kind: "matters" | "contacts", fmt: "csv" | "xlsx" | "json", date = new Date().toISOString().slice(0, 10)) {
  const p = PLATFORMS[platform];
  return `WindSwordAI_${p.short_name.replace(/ /g, "")}_${kind === "matters" ? p.matters_filename_term : p.contacts_filename_term}_${date}.${fmt}`;
}

/** Cells that start like a formula are prefixed with ' so spreadsheets never run them. Phone-like "+1 555..." stays intact. */
export function csvCell(v: unknown): string {
  let s = str(v);
  if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function renderCsv(rows: Row[], columns: string[]): string {
  return `${[columns, ...rows.map((r) => columns.map((c) => str(r[c])))].map((r) => r.map(csvCell).join(",")).join("\n")}\n`;
}

const columnsFor = (platform: string, kind: "matters" | "contacts") => (kind === "matters" ? PLATFORMS[platform].matters_columns : PLATFORMS[platform].contacts_columns);

/** BBAI's review workbook: Review (every row + issues), Import Preview (exactly the CSV rows), Instructions. */
export function renderReviewWorkbook(platform: string, kind: "matters" | "contacts", q: Quality): Buffer {
  const p = PLATFORMS[platform];
  const entity = kind === "matters" ? "Matter" : "Contact";
  const columns = columnsFor(platform, kind);
  const importReady = kind === "matters" ? p.matters_import_ready : p.contacts_import_ready;
  const staging = (kind === "matters" ? p.matters_staging_label : p.contacts_staging_label) ?? "";
  const cells = (r: Row) => columns.map((c) => str(mapRow(r, kind, platform)[c]));
  const lines = [
    `WindSwordAI ${p.display_name} ${entity} Export -- Review Workbook`, "",
    `'${entity} Review' lists every ${entity.toLowerCase()} found, with any data-quality issues noted in the`, "rightmost column. Correct or exclude flagged rows before using the CSV export.", "",
    `'${p.display_name} Import Preview' shows exactly the rows and columns that the CSV`, "export contains -- only rows with no issues.", "",
    importReady ? `This platform's column headers must remain unchanged for ${p.display_name}'s import to work.` : staging,
    ...(p.import_order_note ? [p.import_order_note] : []), ...(p.guidance_url ? [`Reference: ${p.guidance_url}`] : []),
  ];
  return toXlsx([
    { name: `${entity} Review`, rows: [[...columns, "Issues"], ...q.rows.map((r, i) => [...cells(r), q.issues_by_row[i].join("; ")])] },
    { name: `${p.display_name} Import Preview`.slice(0, 31), rows: [columns, ...q.ready.map(cells)] },
    { name: "Instructions", rows: lines.map((l) => [l]) },
  ] as Table[]);
}

export interface Preview { platform: string; export_type: string; row_count: number; ready_count: number; review_count: number; excluded_count: number; duplicate_count: number; status: string; import_ready: boolean; required_fields: string[]; example_filename: string; store_counts: ReturnType<typeof storeCounts> }

function loadStore(snapshot: unknown): MatterStore {
  try { return new MatterStore(snapshot); } catch (err) {
    if (err instanceof MatterStoreError) throw new PlatformExportError(`The Matter/Contact records could not be read: ${err.message}`);
    throw err;
  }
}
function checkArgs(platform: string, kind: string) {
  if (!PLATFORMS[platform]) throw new PlatformExportError(`Unknown platform: ${platform}`);
  if (kind !== "matters" && kind !== "contacts") throw new PlatformExportError(`Unknown export type: ${kind}`);
}

export function previewExport(snapshot: unknown, platform: string, kind: "matters" | "contacts"): Preview {
  checkArgs(platform, kind);
  const store = loadStore(snapshot);
  const q = runDataQualityPass(kind === "matters" ? mattersFromStore(store) : contactsFromStore(store), kind);
  return { platform, export_type: kind, row_count: q.rows.length, ready_count: q.ready.length, review_count: q.review.length, excluded_count: q.excluded.length, duplicate_count: q.duplicates.length, status: overallStatus(kind, q), import_ready: kind === "matters" ? PLATFORMS[platform].matters_import_ready : PLATFORMS[platform].contacts_import_ready, required_fields: columnsFor(platform, kind), example_filename: buildFilename(platform, kind, "csv"), store_counts: storeCounts(store) };
}

/** CSV or Excel for one platform and one kind. Refuses rather than emit an empty file that looks real. */
export function buildExportFile(snapshot: unknown, platform: string, kind: "matters" | "contacts", fmt: "csv" | "xlsx"): { data: Buffer; filename: string; mediaType: string } {
  checkArgs(platform, kind);
  const store = loadStore(snapshot);
  const q = runDataQualityPass(kind === "matters" ? mattersFromStore(store) : contactsFromStore(store), kind);
  if (!q.rows.length) throw new PlatformExportError(overallStatus(kind, q));
  if (fmt === "csv") {
    if (!q.ready.length) throw new PlatformExportError("Missing required data -- nothing is ready to export yet. Use the Excel Review Workbook to see what needs correction.");
    return { data: Buffer.from(renderCsv(q.ready.map((r) => mapRow(r, kind, platform)), columnsFor(platform, kind)), "utf8"), filename: buildFilename(platform, kind, "csv"), mediaType: "text/csv" };
  }
  return { data: renderReviewWorkbook(platform, kind, q), filename: buildFilename(platform, kind, "xlsx"), mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
}

// ---------- JSON (primary format) ----------
export const EXPORT_SCHEMA_VERSION = "1.0";

export interface JsonExport {
  schema_version: string;
  /** Idempotency key: identical content always yields the same key, so re-importing never duplicates records. */
  export_id: string;
  generated_at: string;
  platform: string;
  status: { matters: string; contacts: string };
  counts: { contacts: number; matters: number; review: number; excluded: number; duplicates: number };
  columns: { matters: string[]; contacts: string[] };
  contacts: (Row & { id: string })[];
  matters: (Row & { id: string; client_contact_id: string })[];
  review: { kind: "contact" | "matter"; id: string; name: string; issues: string[] }[];
  excluded: { kind: "contact"; id: string; issues: string[] }[];
  duplicates: { id: string; duplicate_of: string }[];
}

const nonEmpty = (r: Row, cols: string[]): Row => Object.fromEntries(cols.filter((c) => str(r[c]).trim()).map((c) => [c, str(r[c])]));

export function buildJsonExport(snapshot: unknown, opts: { platform?: string; generatedAt?: Date } = {}): JsonExport {
  const platform = opts.platform ?? "clio_manage";
  checkArgs(platform, "matters");
  const store = loadStore(snapshot);
  const cq = runDataQualityPass(contactsFromStore(store), "contacts");
  const mq = runDataQualityPass(mattersFromStore(store), "matters");
  const p = PLATFORMS[platform];

  const idOf = (r: Row) => str(r._store_id);
  const readyContactIds = new Set(cq.ready.map(idOf));
  // A duplicate contact resolves to the contact that was kept, so a matter never points at a dropped record.
  const canonical = new Map<string, string>(cq.duplicates.map((d) => [idOf(d.contact), idOf(d.duplicate_of)]));
  const resolve = (id: string) => canonical.get(id) ?? id;

  const review: JsonExport["review"] = [
    ...cq.review.map((r) => ({ kind: "contact" as const, id: idOf(r), name: fullName(r.first_name, r.last_name) || str(r.company), issues: cq.issues_by_row[cq.rows.indexOf(r)] })),
  ];
  const matters: JsonExport["matters"] = [];
  mq.rows.forEach((m, i) => {
    const issues = [...mq.issues_by_row[i]];
    const clientId = resolve(str(m._client_store_id));
    if (!issues.length && !readyContactIds.has(clientId)) issues.push("The client Contact is not export-ready yet -- resolve its data-quality issues first.");
    if (issues.length) review.push({ kind: "matter", id: idOf(m), name: str(m.description), issues });
    else matters.push({ id: idOf(m), ...nonEmpty(mapMatterRow(m, "clio_manage"), CLIO_MATTERS_COLUMNS), client_contact_id: clientId } as JsonExport["matters"][number]);
  });
  review.sort((a, b) => a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id));
  const contacts = cq.ready.map((c) => ({ id: idOf(c), ...nonEmpty(mapContactRow(c, "clio_manage"), CLIO_CONTACTS_COLUMNS) })).sort((a, b) => a.id.localeCompare(b.id));
  matters.sort((a, b) => a.id.localeCompare(b.id));
  const excluded = cq.excluded.map((r) => ({ kind: "contact" as const, id: idOf(r), issues: cq.issues_by_row[cq.rows.indexOf(r)] }));
  const duplicates = cq.duplicates.map((d) => ({ id: idOf(d.contact), duplicate_of: idOf(d.duplicate_of) })).sort((a, b) => a.id.localeCompare(b.id));

  const body = { platform, contacts, matters, review, excluded, duplicates };
  const out: JsonExport = {
    schema_version: EXPORT_SCHEMA_VERSION,
    export_id: `exp_${createHash("sha256").update(JSON.stringify([EXPORT_SCHEMA_VERSION, body])).digest("hex").slice(0, 24)}`,
    generated_at: (opts.generatedAt ?? new Date()).toISOString(),
    platform,
    status: { matters: overallStatus("matters", mq), contacts: overallStatus("contacts", cq) },
    counts: { contacts: contacts.length, matters: matters.length, review: review.length, excluded: excluded.length, duplicates: duplicates.length },
    columns: { matters: p.matters_columns, contacts: p.contacts_columns },
    contacts, matters, review, excluded, duplicates,
  };
  validateJsonExport(out);
  return out;
}

/** Validation before anything is written. Throws on the first problem; never returns a partial result. */
export function validateJsonExport(x: unknown): asserts x is JsonExport {
  const bad = (why: string): never => { throw new PlatformExportError(`Export failed validation: ${why}.`); };
  if (!x || typeof x !== "object") return bad("not an object");
  const e = x as Partial<JsonExport>;
  if (e.schema_version !== EXPORT_SCHEMA_VERSION) bad("schema_version");
  if (typeof e.export_id !== "string" || !/^exp_[0-9a-f]{24}$/.test(e.export_id)) bad("export_id");
  if (typeof e.generated_at !== "string" || Number.isNaN(Date.parse(e.generated_at))) bad("generated_at");
  if (!e.platform || !PLATFORMS[e.platform]) bad("platform");
  if (!Array.isArray(e.contacts) || !Array.isArray(e.matters) || !Array.isArray(e.review) || !Array.isArray(e.excluded) || !Array.isArray(e.duplicates)) bad("missing sections");
  const cids = new Set<string>();
  for (const c of e.contacts!) { if (!c.id || cids.has(c.id)) bad(`contact ${c.id ?? "?"}`); cids.add(c.id); if (validateContactRow(c as Row).length) bad(`contact ${c.id} fails validation`); }
  const mids = new Set<string>();
  for (const m of e.matters!) { if (!m.id || mids.has(m.id)) bad(`matter ${m.id ?? "?"}`); mids.add(m.id); if (!cids.has(m.client_contact_id)) bad(`matter ${m.id} has no exported client`); if (!m.description) bad(`matter ${m.id} has no description`); }
  for (const d of e.duplicates!) if (!cids.has(d.duplicate_of)) bad(`duplicate ${d.id} points at a contact that was not exported`);
  const c = e.counts;
  if (!c || c.contacts !== e.contacts!.length || c.matters !== e.matters!.length || c.review !== e.review!.length || c.excluded !== e.excluded!.length || c.duplicates !== e.duplicates!.length) bad("counts");
}

/** Stable, human-diffable JSON. */
export const toJson = (x: JsonExport) => `${JSON.stringify(x, null, 2)}\n`;
