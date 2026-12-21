# Sword Blade

The application dashboard (`/sword-blade`): fast-travel tiles for every tool, grouped Work, Intelligence, File prep and Library, plus the three engines underneath (Sea Tern Model, Crab Tracker Tool, Swordfish Speed). The sidebar shows the same groups as collapsible sections.

One catalog, `lib/blade-tools.ts`, drives the tiles, the sidebar, search and the "coming soon" pages (`/tools/<slug>`). To make a tool real: build its page, point `href` at it and set `status: "ready"`.

Ready now: Migrate (folder copy, see `docs/LOCAL_FILES_ENGINE.md`) and Assistant (chat). Planned, ported from BlackBowAI: Review, Create (Clio exports, see `docs/MATTER_EXPORT.md`), Fox, Gecko Check, Shark OCR, Badger Repair, Library, Search, Owl Viewer. Radar is intentionally left behind.

Tool glyphs use the animal emoji from the BBAI names for now; they can be replaced with brand icons without touching the catalog structure.
