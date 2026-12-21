# Local files engine (BBAI port, step 2): copy a folder safely

Ported from BlackBowAI's `backend/crab_tracker.py` and `backend/folder_safety.py` into `gateway/src/files/`. It runs on the user's own machine (the local gateway), on real folders. No login, no hosting.

- **Two separate steps.** `planFolderCopy` (Analyze) reads and hashes the source and returns a manifest; it writes nothing to the destination and never approves anything. `applyFolderCopy` copies only rows a human approved (`approveRows`).
- **Copy only.** Originals are never modified, moved, renamed or deleted. Nothing is overwritten (collisions get `__1`, `__2`; an existing folder gets `Name__1`).
- **Verified.** Every file goes through `CrabTracker.verifiedCopy`: preflight, copy to a temp name, check size and SHA-256, atomically claim the final name, log. Source files that changed after Analyze are held for review.
- **Contained.** Every path is checked to stay inside the destination root, including `..` and symlinks. A destination inside the source (or identical to it) is refused.
- **Optional sorting and renaming**, decided in the plan so they are visible before anything is copied: sort by `keep` (same structure) or `by_type`; rename `keep` or `tidy`, with an optional prefix. Windows-unsafe names are made safe.
- **Audit and undo.** An append-only `crab_trail.jsonl` records classify, copy and run events; `rollbackRun` removes only that run's untouched copies and never the source.
- Differences from BBAI: skips symlinks and OS junk (`.DS_Store`, `Thumbs.db`), keeps empty folders, falls back to an exclusive copy on filesystems without hardlinks (exFAT), and strips trailing dots/spaces from whole names.

Not yet: HTTP routes and the native folder picker, the Sword Blade UI, classification tiers, OCR triage. See `docs/MATTER_EXPORT.md` for the matter/contact side.
