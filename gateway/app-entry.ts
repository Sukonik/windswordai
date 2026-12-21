// Entry point of the downloadable WindSwordAI Local app (macOS .app, Windows folder). It only chooses where things
// live, then starts the same gateway as `npm run start:local`: no sign-in, everything on this computer.
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { isSea } from "node:sea";

const env = process.env;
const set = (k: string, v: string) => { if (!env[k]) env[k] = v; };

if (isSea()) {
  const exeDir = dirname(process.execPath);
  const os = platform();
  // macOS: <App>.app/Contents/MacOS/windsword  ->  <App>.app/Contents/Resources/out. Windows/Linux: out/ next to the program.
  set("WINDSWORD_STATIC_DIR", os === "darwin" ? join(exeDir, "..", "Resources", "out") : join(exeDir, "out"));
  set("WINDSWORD_STATE_DIR", os === "darwin" ? join(homedir(), "Library", "Application Support", "WindSwordAI")
    : os === "win32" ? join(env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "WindSwordAI")
    : join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "windswordai"));
}
set("WINDSWORD_APP", "1");
set("WINDSWORD_HOST", "127.0.0.1");
set("WINDSWORD_AUTH", "off");

void import("./server.ts");
