# Matter and contact store + Clio export (BBAI port, step 1)

Ported from the BBAI handoff spec (`matter_store.py`, `platform_exports.py`) as dependency-free TypeScript in `gateway/src/matters/`. Built from the written spec; the BBAI source was not available, so behavior should be compared against it.

- **Store** (`store.ts`): proposals start `proposed`; only a named human can approve/reject (analyze cannot). Ids derive from the exact source path; lookalike paths (case/spacing) stay separate and flagged. Stale records, explicit contact-matter links, one primary per matter, rename/edit, audit trail. `exportable()` = approved and not stale. Corrupt snapshots throw.
- **Export** (`export.ts`): JSON is primary, `schema_version` "1.0", stable ids, `export_id` idempotency key (hash of content, independent of time), contacts deduplicated (email, else name+type; lowest id canonical, others listed as `aliases`), validation before anything is written. Client = primary contact, or the sole linked exportable contact; otherwise the matter goes to `review` (`no_client_link`, `ambiguous_client`, `client_not_exportable`, `lookalike_path`), never guessed. Corrupt store raises `PlatformExportError`.
- **CSV / Excel** (`toCsv`, `xlsx.ts`): views of the same tables (contacts, matters, review). Cells starting with `= + - @` are prefixed with `'`; the xlsx writer uses inline strings only (no formulas).

Not done yet: persistence/DB, per-firm isolation, UI, the Clio field mapping (needs Clio's import/API spec: confirm file import vs API first), analyze/apply manifest, regression gate.
