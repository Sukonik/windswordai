# WindSwordAI ⚔️

### Secure legal AI workspace · local-first by default

### 🌐 [Open the live WindSwordAI demo](https://sukonik.github.io/windswordai/)

**Status:** Live demo on GitHub Pages · real Google sign-in and provider gateway built · BlackBowAI's core is being brought in (see [The BlackBowAI pivot](#the-blackbowai-pivot))

> **Open by code. Private by data.**

WindSwordAI is a secure AI workspace for legal teams, combining conversational AI, document analysis, grounded answers, citations, drafting, research, and matter-aware workflows.

The current public site is a **synthetic-data interface demo**. It is intentionally safe to explore without real legal documents or live provider credentials.

### 🧭 Explore the live demo

| Experience | Live page |
| --- | --- |
| ⚔️ **Home** | [Open WindSwordAI](https://sukonik.github.io/windswordai/) |
| 💬 **Chat** | [Open the chat workspace](https://sukonik.github.io/windswordai/chat/) |
| 📁 **Matters** | [Open Matters](https://sukonik.github.io/windswordai/matters/) |
| 🌙 **Night Studio** | [Open Night Studio](https://sukonik.github.io/windswordai/night-studio/) |
| 🪽 **About** | [Open About WindSwordAI](https://sukonik.github.io/windswordai/about/) |
| 📊 **Status** | [Open build status](https://sukonik.github.io/windswordai/status/) |
| ⚙️ **Settings** | [Open Settings](https://sukonik.github.io/windswordai/settings/) |
| 🕘 **Versions** | [Every release, with screenshots](https://sukonik.github.io/windswordai/versions/) |

### 🧪 Review + publish

- **Live production site:** [https://sukonik.github.io/windswordai/](https://sukonik.github.io/windswordai/)
- **CI + downloadable review artifacts:** [WindSwordAI CI](https://github.com/Sukonik/windswordai/actions/workflows/ci.yml)
- **GitHub Pages deployments:** [Pages workflow](https://github.com/Sukonik/windswordai/actions/workflows/pages.yml)
- **Development roadmap:** [Open issues](https://github.com/Sukonik/windswordai/issues)
- **Current mobile/web-first pass:** [PR 02C / issue #17](https://github.com/Sukonik/windswordai/issues/17)

Every major UI PR is expected to leave behind a browser-reviewable demo and/or a downloadable `windsword-pr-XX-review` artifact with screenshots, test output, and the static build.

### Responsive-first standard

WindSwordAI uses a project-wide **mobile-first / web-first** interaction standard. [GoldenSunAI](https://sukonik.github.io/goldensunai/index.html) is the responsiveness benchmark for navigation smoothness, spacing, breakpoint behavior, controls, accessibility, and perceived speed.

See [`docs/RESPONSIVE_FIRST.md`](docs/RESPONSIVE_FIRST.md) for the required responsive rules that apply to **every future interface and integration PR**.

### Current build

| Layer | Status |
| --- | --- |
| Next.js + TypeScript foundation, responsive shell, dark + light themes | ✅ Implemented |
| GitHub Pages publishing + review artifacts, [Versions page](https://sukonik.github.io/windswordai/versions/) | ✅ Implemented |
| Provider gateway: one policy gate, Secure Local mode, audit, compare ([PR 03](docs/PR03_GATEWAY.md)) | ✅ Implemented |
| Account linking for AI providers ([PR 03B](docs/PR03B_ACCOUNT_LINKING.md)) | ✅ Implemented |
| Sign in with Google, per-user data, Settings → Connections ([PR 03C](docs/PR03C_HOSTED_AUTH.md)) | ✅ Implemented · optional; not needed for WindSwordAI Local · hosted alpha on the back burner |
| Local folder copy (verified, approve-first) and the Migrate page ([local engine](docs/LOCAL_FILES_ENGINE.md)) | ✅ Implemented · in review · not yet run on macOS/Windows |
| Sword Blade dashboard for the BBAI tool suite ([docs](docs/SWORD_BLADE.md)) | ✅ In review |
| Matter + contact store and Clio-ready exports ([BBAI port 1](docs/MATTER_EXPORT.md)) | ✅ Core logic implemented · no UI or database yet |
| Document sorting suite, online (upload-based) | 🧭 Next, ported from BlackBowAI |
| Local + online AI switch, offline mode | 🧭 Next |
| Secure document + image loaders | 🧭 PR 04 |
| LQ.AI retrieval + citations | 🧭 PR 05 |
| Matter workspace | 🧭 PR 06 |
| Night Studio team workflows | 🧭 PR 07 |
| Document Repair 2.0 / OCR 3.0 | 🧭 PR 08–09 |
| Harvey LAB-style sandbox + evaluation | 🧭 PR 10 |

## The BlackBowAI pivot

**BlackBowAI (BBAI)** is a local desktop app that sorts large legal document archives for a municipal counsel office. WindSwordAI is now where that work continues: BBAI's core is being ported into WindSwordAI's web interface instead of being rebuilt, so one product covers both document operations and secure AI.

What this means in practice:

- **One sleek web interface.** The same responsive WindSwordAI app (phone, tablet, desktop) becomes the front end for document sorting, matter and contact records, exports and AI chat.
- **Local and web AI, your choice.** One provider interface with three modes: **local-only** (for example Ollama on the user's own machine), **online** (a hosted model through the gateway), and **hybrid** (escalate only low-confidence files). Local-only stays a first-class mode, and a firm can require it. The gateway's policy already blocks protected content from reaching a cloud provider.
- **Internet for the app, not for your documents.** The application is delivered over the web, so it loads and updates online. Looking at, searching and working with documents and files does not have to need the internet: files stay in local storage on the user's own machine, and with local AI (for example Ollama) users can keep working offline through the same web interface. The online AI option is a choice, not a requirement. *This is the direction, not yet built:* today the demo is online with synthetic data; offline use needs the app cached for offline start (a PWA) plus a local gateway or small helper, and lightweight in-browser models are being evaluated as a first tier for simple tasks.
- **Frameworks, not one-offs.** Reusable pieces such as the provider gateway, WindSword Connect (credentials and service connections set up from the browser), and the matter/contact store are built as frameworks that later features share.
- **BBAI's safety rules carry over.** Analyze and apply stay two separate steps; only human-approved rows move forward; originals are never modified and nothing is overwritten; the audit trail is never optional; risk flags are advisory except real errors and low confidence.

### What has been ported so far

| BBAI piece | In WindSwordAI |
| --- | --- |
| Matter and contact store (`matter_store.py`) | ✅ [`gateway/src/matters/store.ts`](gateway/src/matters/store.ts) |
| Platform exports for Clio and others (`platform_exports.py`) | ✅ [`gateway/src/matters/export.ts`](gateway/src/matters/export.ts), plus a versioned JSON export. Output is checked against BBAI's own code (byte-identical CSV). See [`docs/MATTER_EXPORT.md`](docs/MATTER_EXPORT.md) |
| Classification tiers (rules → local model → cross-checks → fingerprint) | 🧭 Planned, with a hosted-model tier alongside local |
| Audit trail (CTT event model) | 🧭 Planned (the gateway already keeps a no-secrets audit) |
| OCR triage (Swordfish Speed) and document packets | 🧭 Planned |
| Regression gate (Golden corpora) | 🧭 Planned |

BlackBowAI itself continues as the local desktop edition. Not yet decided: whether firms upload documents or connect to their storage, how hosted AI handles privileged documents (retention, residency, forced local-only), and whether Clio is fed by file import or its API.

WindSwordAI remains an independent open project that also draws on open-source legal AI work (see Open-Source Research below).

> **Development note:** Security and architecture items below describe project requirements and implementation targets unless specifically marked as complete.

## Core Product Direction

WindSwordAI should feel as natural to use as a modern general-purpose AI assistant while adding controls appropriate for legal work.

Planned core capabilities include:

- Conversational AI chat
- Secure file and photo upload
- PDF, DOCX, XLSX, PPTX, image, and email analysis
- Matter- and project-aware workspaces
- Grounded document answers with citations
- Drafting, summarization, comparison, timelines, and extraction
- Legal research workflows
- Multiple AI provider support
- Local/self-hosted model support
- Auditable document and model activity
- Responsive web/PWA experience

## The `+` Menu

The chat composer is intentionally simple:

```text
[ + ]  Ask WindSwordAI...  [voice]  [↑]
```

The **+** button is the expandable action hub for everything beyond plain text.

Initial actions:

- Add photos
- Add files
- Add from matter
- Add recent documents

Future actions may include:

- Connect source
- Legal research
- Compare documents
- Create draft
- Tools / skills
- External connectors

The goal is to keep the main chat interface clean while allowing new capabilities to be added without redesigning the composer.

## Security Principle

### Open source does not mean open data.

The WindSwordAI source code may be public while legal documents, prompts, matter data, embeddings, databases, credentials, and audit records remain inside the user's controlled environment.

The primary security target is:

> **Uploaded legal documents must not leave the controlled deployment environment by default.**

Planned safeguards include:

- Local/self-hosted document storage
- Local parsing and OCR
- Local embeddings and vector search
- Local or explicitly approved inference
- Encryption at rest and in transit
- Role-based access controls
- Matter/workspace isolation
- Audit logging
- Configurable retention and deletion
- No customer-document training
- Restricted outbound network access
- Sandboxed document processing
- Cloud-model access disabled for protected document workflows unless explicitly enabled by an administrator

A future secure deployment should be able to operate document workflows with **no document egress**.

### Secure Local Mode

A document-bearing conversation may be locked into a secure local mode:

```text
Legal Document
      ↓
Secure Upload
      ↓
Isolated Parser / OCR
      ↓
Local Embeddings
      ↓
Local Vector Search
      ↓
Local LLM
      ↓
Answer + Citations
```

Cloud research and external providers should remain a separate, policy-controlled lane.

## Planned Architecture

```text
                    WindSwordAI
                         │
              Chat / Matters / +
                         │
                Application Layer
                         │
       ┌─────────────────┼─────────────────┐
       │                 │                 │
   Authentication    Document Layer    Audit Layer
       │                 │                 │
       └─────────────────┼─────────────────┘
                         │
                  Inference Gateway
                         │
          ┌──────────────┼──────────────┐
          │              │              │
      Local LLM       OpenAI        Other Approved
     / Ollama         Adapter          Providers
          │
          ▼
   Local Retrieval
   + Citation Layer
```

The **Inference Gateway** is intended to be the policy boundary between WindSwordAI and model providers. Documents should not be sent directly from the UI to third-party AI services.

## Secure Document Processing

WindSwordAI is exploring a disposable sandbox model for untrusted legal files:

```text
Upload
  ↓
Encrypted Storage
  ↓
Disposable Document Sandbox
  ↓
Network Disabled
  ↓
PDF / DOCX / XLSX / PPTX Parsing
  ↓
Sanitized Extracted Representation
  ↓
Local Retrieval / Indexing
  ↓
Sandbox Destroyed
```

This design is influenced by the isolated legal-agent workspace approach used in Harvey LAB.

## Technology Direction

Initial technical direction:

- **Frontend / web app:** Next.js + TypeScript
- **Backend / AI services:** Python + FastAPI
- **Local AI:** Ollama and compatible self-hosted runtimes
- **Retrieval:** local embeddings + vector search
- **Storage:** controlled local/self-hosted object storage
- **Database:** PostgreSQL-compatible architecture
- **Deployment:** web-first, with self-hosted/local deployment support

Technology choices may evolve as the project moves from prototype to production.

## Open-Source Research

WindSwordAI is an independent project, but several open-source legal AI projects provide useful technical reference points.

### LQ.AI

**LegalQuants/lq-ai** is a primary architectural research target for:

- Legal RAG
- Citation verification
- Inference gateway patterns
- Provider abstraction
- Skills/workflows
- Privacy-oriented deployment

LQ.AI is licensed under Apache License 2.0.

https://github.com/LegalQuants/lq-ai

### Harvey LAB

**harveyai/harvey-labs** is a primary research target for:

- Sandboxed legal-agent execution
- Closed workspaces
- Provider adapters
- Legal task evaluation
- Model benchmarking
- Agent tooling

Harvey LAB is licensed under the MIT License.

https://github.com/harveyai/harvey-labs

### Judicex

**JustVugg/judicex** is a useful reference for:

- Grounded-answer behavior
- Evidence-aware responses
- Abstention when support is insufficient
- Provider abstraction

Judicex is licensed under Apache License 2.0.

https://github.com/JustVugg/judicex

### Mike

**Open-Legal-Products/mike** is useful as a UX and workflow reference.

Because Mike is licensed under AGPL-3.0, WindSwordAI should treat it primarily as design/workflow inspiration unless AGPL-covered code is deliberately introduced.

https://github.com/Open-Legal-Products/mike

## Relationship to BlackBowAI

BlackBowAI and WindSwordAI started as siblings: BlackBowAI for records, migration, classification and search; WindSwordAI for secure AI chat, reasoning, research and drafting. They are now converging. See [The BlackBowAI pivot](#the-blackbowai-pivot). BlackBowAI remains the local desktop edition.

## Visual Direction

WindSwordAI's design language is inspired by a wind-forged sword aesthetic:

- Steel / chrome
- Neon bright blue
- White controls and text
- Dark gray / black gradient surfaces
- Optional light and dark modes
- Blue hover, focus, and selection states
- Red glow reserved for key wake / processing interactions
- Responsive, atmospheric UI behavior

The bottom chat composer should keep the **+**, voice, and send controls prominent across desktop and mobile layouts.

## License

WindSwordAI is released under the **Mozilla Public License 2.0 (MPL-2.0)**.

MPL 2.0 keeps modifications to covered WindSwordAI source files open while allowing the project to interoperate with separately licensed or proprietary systems.

See [LICENSE](LICENSE).

## Security Notice

WindSwordAI is under active development and should not currently be treated as a certified legal-security or compliance product.

References to SOC 2, enterprise legal security practices, local-only processing, or comparable controls describe design goals unless and until those controls are implemented, tested, documented, and independently assessed.
## Developer quick start

- **Run locally:** `npm run start:local`, then open http://localhost:8787 and use Settings → AI Connections. Details: [`docs/PR03_GATEWAY.md`](docs/PR03_GATEWAY.md).
- **Sign-in and credentials:** [`docs/PR03C_HOSTED_AUTH.md`](docs/PR03C_HOSTED_AUTH.md), [`docs/GITHUB_SECRETS_HANDOFF.md`](docs/GITHUB_SECRETS_HANDOFF.md), [`docs/LIVE_ALPHA_RENDER.md`](docs/LIVE_ALPHA_RENDER.md) (Render hosting is on the back burner; deploys use GitHub Pages).
- **Versions page:** add an entry to `lib/versions.json` after each merge ([`docs/VERSIONS.md`](docs/VERSIONS.md)).
