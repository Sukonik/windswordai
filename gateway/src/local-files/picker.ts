// Native folder picker, like BBAI's folder_picker.py: a short-lived subprocess so a missing display or dialog tool
// fails cleanly instead of taking the server down. macOS: Finder via osascript. Windows: the Explorer folder dialog
// via PowerShell. Linux: zenity or kdialog if installed.
import { execFile } from "node:child_process";
import { platform } from "node:os";

export type PickResult = { path: string } | { cancelled: true } | { unavailable: string };

function run(cmd: string, args: string[], timeoutMs: number): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: false, maxBuffer: 1 << 20 }, (error, stdout, stderr) => {
      const code = error ? ((error as NodeJS.ErrnoException & { code?: number | string }).code === "ENOENT" ? 127 : (typeof (error as { code?: unknown }).code === "number" ? ((error as { code: number }).code) : 1)) : 0;
      resolve({ code, out: String(stdout).trim(), err: String(stderr).trim() });
    });
  });
}

const psQuote = (s: string) => s.replace(/'/g, "''");
const appleQuote = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');

export async function pickFolder(title = "Select a folder", timeoutMs = 10 * 60_000): Promise<PickResult> {
  const os = platform();
  if (os === "darwin") {
    const r = await run("osascript", ["-e", `POSIX path of (choose folder with prompt "${appleQuote(title)}")`], timeoutMs);
    if (r.code === 0 && r.out) return { path: r.out.replace(/\/+$/, "") || "/" };
    if (/-128|User canceled/i.test(r.err)) return { cancelled: true };
    return { unavailable: r.err || "The Finder folder chooser could not open." };
  }
  if (os === "win32") {
    const script = `Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${psQuote(title)}'; $d.ShowNewFolderButton = $true; $f = New-Object System.Windows.Forms.Form; $f.TopMost = $true; if ($d.ShowDialog($f) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`;
    const r = await run("powershell.exe", ["-NoProfile", "-STA", "-Command", script], timeoutMs);
    if (r.code === 0) return r.out ? { path: r.out } : { cancelled: true };
    return { unavailable: r.err || "The Windows folder chooser could not open." };
  }
  for (const [cmd, args] of [["zenity", ["--file-selection", "--directory", `--title=${title}`]], ["kdialog", ["--getexistingdirectory", ".", "--title", title]]] as [string, string[]][]) {
    const r = await run(cmd, args, timeoutMs);
    if (r.code === 0) return r.out ? { path: r.out } : { cancelled: true };
    if (r.code === 1 && !r.err) return { cancelled: true };
  }
  return { unavailable: "No folder chooser is available on this system. Type the folder path instead." };
}
