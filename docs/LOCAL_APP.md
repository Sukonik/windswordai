# WindSwordAI Local: the downloadable app

A small app for Mac and Windows that runs WindSwordAI on your own computer. Double-click it; your browser opens the full WindSwordAI interface. Files are only ever copied, never changed or deleted. No Google login, no account, no hosting.

## How it works
- One program holds the same local gateway used for development (`gateway/`), plus the built interface. It listens only on `localhost` and opens your default browser.
- The browser is the interface; the program is the only part that can touch your folders (browsers can't copy or move folders reliably, and Safari can't at all).
- Your settings, audit trail and encrypted keys live in your user folder (`~/Library/Application Support/WindSwordAI` on Mac, `%APPDATA%\WindSwordAI` on Windows).
- Open it again while it's running and it just opens the page. It quits from the **Quit** link in Migrate, or by itself after 45 idle minutes (never during a copy).

## Build and download
GitHub builds it for free: Actions → **WindSwordAI Local app** → Run workflow. It builds Mac (Apple Silicon and Intel), Windows and Linux, starts each build and checks it serves the app and quits cleanly, then offers the zips on the run page. Pushing a tag like `local-v0.1.0` also publishes them on the Releases page.
Locally: `npm run build:app` builds for the machine you run it on.

## First run (the app is not code-signed yet)
- **Mac:** unzip, move *WindSwordAI Local* to Applications, then **right-click it → Open → Open** (once). Later you can double-click.
- **Windows:** unzip, run *WindSwordAI Local.exe*; if "Windows protected your PC" appears, choose **More info → Run anyway**.
Signing and notarizing (Apple Developer ID, a Windows certificate) removes those prompts; they cost money, so they are deferred.

## Technical notes
Node single-executable application (SEA): `esbuild` bundles `gateway/app-entry.ts`; `postject` injects the bundle into a copy of the Node binary; on macOS the binary and bundle are ad-hoc signed so Apple Silicon will run them. The macOS build is an `.app` with `LSUIElement` (no Dock icon). Built and smoke-tested on Linux locally; the Mac and Windows builds are produced and smoke-tested by CI.
