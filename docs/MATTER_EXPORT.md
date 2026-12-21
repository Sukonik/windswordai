# Matter and contact store + Clio-ready exports (BBAI port, step 1)

Ported from BlackBowAI (`Sukonik/blackbowai9` @ `e07ac6d`) as dependency-free TypeScript in `gateway/src/matters/`:

| BBAI | WindSwordAI |
|---|---|
| `backend/matter_store.py` | `store.ts`: same record shapes, ids (`mc_` + sha256(kind\|exact path)), flags, candidate rules, audit with before/after |
| `backend/platform_exports.py` | `export.ts`: Clio's verbatim 14 + 31 column headers (also Lawcus, Filevine, iManage, Generic), validators, dedupe, data-quality pass, review workbook |
| (new) | `buildJsonExport`: versioned JSON (primary), `export_id` idempotency key, validation before writing |

## Fidelity
`tests/fixtures/bbai-store-parity.json` and `bbai-export-parity.json` were produced by running BBAI's own `matter_store.py` and `platform_exports.py` on the same synthetic inputs. The tests require identical ids, names, flags and contact candidates at depth 1/2/3, identical preview counts and statuses, and **byte-identical CSV** for all five platforms and both kinds. Differences are deliberate: filenames use the `WindSwordAI_` prefix, and CSV cells that start like a formula (`= @`, or `+`/`-` followed by non-numeric text) get a leading `'`.

## Rules kept
Only approved, non-stale records export. A matter's client comes only from an explicit link (the primary contact, or the sole linked exportable contact); several links without a primary, or none, goes to review and is never guessed. A corrupt store raises `PlatformExportError` and nothing partial is written; CSV refuses to write a file with no ready rows. Analyze never approves; re-proposing never resets a decision.

## JSON export (primary)
`schema_version` "1.0"; `contacts` and `matters` hold ready rows in Clio's column names with stable store ids (`matters[].client_contact_id` always points at an exported contact; duplicates resolve to the kept one); `review`, `excluded` and `duplicates` explain everything held back; `export_id` is a hash of the content (time excluded) so re-imports never duplicate.

## Not done
Persistence (a database per firm; the store is a snapshot the caller saves), per-firm isolation, UI, `propose_from_manifest` from real uploads, and the manifest-derived legacy path. Clio's current import is file-based; whether to go through the Clio API is still the open question for the Clio contact.
