# WindSwordAI desktop app

The WindSwordAI desktop app is the existing **BlackBowAI** app (a Tauri shell around BBAI's browser interface and its Python engine) with a WindSwordAI skin on top. BlackBowAI stays the single source of truth; nothing is rebuilt here.

- `skin/apply.mjs` renames (BlackBowAI to WindSwordAI, including exported Clio file names), repaints (sapphire theme as the default, steel and graphite surfaces, the WindSwordAI mark), hides Radar, and rewrites the bundle config (name, identifier, Mac `.app` + `.dmg`, no bundled OCR tools, never the Authority Pack). It fails loudly if BlackBowAI changes in a way it doesn't expect.
- `skin/windsword-skin.css` / `.js`: the repaint and the default theme.
- `skin/make-icon.mjs`: builds the app icon from the stone tile.
- `.github/workflows/desktop-app.yml`: checks out BlackBowAI at a pinned commit, applies the skin, freezes the Python engine, builds the Mac app on Apple Silicon and Intel runners, starts it, and attaches downloads.

Run: Actions, **WindSwordAI desktop app**, Run workflow. To publish a download page, set `publish_tag` (for example `desktop-v0.2.0`).

Unsigned: on first open, System Settings, Privacy and Security, **Open Anyway**.
Not yet: bundled OCR tools on Mac (Tesseract and qpdf are detected, with BBAI's own install guidance), Windows build from here (BlackBowAI already builds its own Windows installer), signing and notarizing.

BlackBowAI is a private repository, so the build needs a read-only token saved as the repository secret `BBAI_READ_TOKEN` (GitHub, Settings, Secrets and variables, Actions). Check it with Actions, **Credential status**.
