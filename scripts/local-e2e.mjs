// End-to-end test of the local folder tools: the real UI + the real local gateway on real temp folders (synthetic files).
// Needs `node scripts/build-local.mjs` first (the UI the gateway serves itself).
import { spawn } from "node:child_process";
import { request } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch } from "./lib-browser.mjs";

const PORT = 8794;
const base = `http://localhost:${PORT}`;
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: Boolean(ok), detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  -> ${JSON.stringify(detail)}`}`); };

const work = mkdtempSync(join(tmpdir(), "ws-local-e2e-"));
const src = join(work, "Parent A", "Smith Matter");
mkdirSync(join(src, "Pleadings"), { recursive: true });
writeFileSync(join(src, "Complaint  FINAL_v2 .pdf"), "complaint"); writeFileSync(join(src, "Pleadings", "Answer.docx"), "answer"); writeFileSync(join(src, "Pleadings", "notes.txt"), "notes"); writeFileSync(join(src, ".DS_Store"), "junk");

const child = spawn("node", ["gateway/server.ts"], { env: { ...process.env, WINDSWORD_PORT: String(PORT), WINDSWORD_STATE_DIR: join(work, "state"), WINDSWORD_STATIC_DIR: "out", WINDSWORD_AUTH: "off" }, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; child.stdout.on("data", (d) => (log += d)); child.stderr.on("data", (d) => (log += d));
for (let i = 0; i < 60; i++) { try { if ((await fetch(`${base}/v1/health`)).ok) break; } catch { /* starting */ } await new Promise((r) => setTimeout(r, 100)); }

mkdirSync("review/screenshots", { recursive: true });
const browser = await launch();
const errors = [];
try {
  for (const vp of [{ width: 390, height: 844, tag: "390" }, { width: 1440, height: 1000, tag: "1440" }]) {
    const t = `[${vp.tag}]`;
    const dest = join(work, `Parent B ${vp.tag}`); mkdirSync(dest, { recursive: true }); // a fresh destination per pass
    const ctx = await browser.newContext({ viewport: vp });
    const page = await ctx.newPage();
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${base}/migrate/`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Migrate", exact: true }).waitFor();
    await page.getByLabel("Folder to copy").waitFor();
    check(`${t} the folder tools are available in WindSwordAI Local`, (await page.getByText("Folder tools need WindSwordAI Local").count()) === 0);
    check(`${t} no page overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
    await page.screenshot({ path: `review/screenshots/migrate-form-${vp.tag}.png` });

    // Wrong destination first: inside the source.
    await page.getByLabel("Folder to copy").fill(src);
    await page.getByLabel("Copy it into this folder").fill(join(src, "Pleadings"));
    await page.getByRole("button", { name: /Analyze/ }).click();
    await page.getByText(/nested inside the source/i).waitFor();
    check(`${t} a destination inside the source is refused with a plain message`, true);

    await page.getByLabel("Copy it into this folder").fill(dest);
    await page.getByLabel("File names").selectOption("tidy");
    await page.getByRole("button", { name: /Analyze/ }).click();
    await page.getByRole("heading", { name: /Plan: Smith Matter/ }).waitFor();
    check(`${t} Analyze copied nothing`, !existsSync(join(dest, "Smith Matter")));
    check(`${t} the plan shows tidy names`, (await page.getByText("Complaint FINAL v2.pdf").count()) === 1);
    const countText = await page.getByRole("group", { name: "Count check" }).innerText();
    check(`${t} the count check adds up and names what was skipped`, /found 4 items/.test(countText) && /3 files ready/.test(countText) && /1 skipped: operating system file/.test(countText), countText);
    await page.getByText("See every skipped item").click();
    check(`${t} every skipped item is listed with its reason`, (await page.getByRole("region", { name: "Skipped items" }).innerText()).includes(".DS_Store"));
    await page.screenshot({ path: `review/screenshots/migrate-plan-${vp.tag}.png` });

    await page.getByLabel("Copy Pleadings/notes.txt").uncheck();
    await page.getByRole("button", { name: /Approve and copy 2 files/ }).click();
    await page.getByRole("heading", { name: /Copy finished/ }).waitFor();
    const folder = join(dest, "Smith Matter");
    check(`${t} approved files were copied into a new folder`, existsSync(join(folder, "Complaint FINAL v2.pdf")) && readFileSync(join(folder, "Pleadings", "Answer.docx"), "utf8") === "answer", folder);
    check(`${t} the unchecked file was not copied`, !existsSync(join(folder, "Pleadings", "notes.txt")));
    check(`${t} the original folder is untouched`, readFileSync(join(src, "Pleadings", "notes.txt"), "utf8") === "notes" && existsSync(join(src, "Complaint  FINAL_v2 .pdf")) && existsSync(join(src, ".DS_Store")));
    check(`${t} the result says the original was not changed`, /original folder was not changed/i.test(await page.locator(".migrate").innerText()));
    await page.screenshot({ path: `review/screenshots/migrate-done-${vp.tag}.png` });

    await page.getByRole("button", { name: "Undo this copy" }).click();
    await page.getByText(/Removed 2 copied files/).waitFor();
    check(`${t} Undo removes only the copied files and leaves the original alone`, !existsSync(join(folder, "Complaint FINAL v2.pdf")) && existsSync(join(src, "Complaint  FINAL_v2 .pdf")));
    await ctx.close();
  }
  // A file that cannot be copied is named, with a plain reason, and the rest still copies.
  {
    const src2 = join(work, "Parent C", "Long Names"); mkdirSync(src2, { recursive: true });
    writeFileSync(join(src2, "short.pdf"), "short"); writeFileSync(join(src2, `${"x".repeat(120)}.pdf`), "long");
    let deep = join(work, "Parent D"); while (deep.length < 150) deep = join(deep, "a-long-folder-name-for-testing");
    mkdirSync(deep, { recursive: true });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await ctx.newPage();
    await page.goto(`${base}/migrate/`, { waitUntil: "networkidle" });
    await page.getByLabel("Folder to copy").fill(src2); await page.getByLabel("Copy it into this folder").fill(deep);
    await page.getByRole("button", { name: /Analyze/ }).click();
    await page.getByRole("button", { name: /Approve and copy 2 files/ }).click();
    await page.getByRole("heading", { name: /Copied, with some files to check/ }).waitFor();
    const text = await page.locator(".migrate").innerText();
    check("[fail case] one file copied and one could not be", /1 file copied/.test(text) && /1 could not be copied/.test(text), text.slice(0, 300));
    check("[fail case] the file that failed is named with a plain reason", (await page.getByRole("region", { name: "Files not copied" }).innerText()).includes("too long (over 240 characters)"));
    await page.screenshot({ path: "review/screenshots/migrate-failed-1440.png" });
    await ctx.close();
  }
  const trail = readFileSync(join(work, "state", "crab_trail.jsonl"), "utf8");
  check("the audit trail recorded classify, copy and rollback events", /"classified"/.test(trail) && /"copied"/.test(trail) && /"rolled_back"/.test(trail));
  check("gateway output never printed folder contents", !/complaint|answer bytes/i.test(log));
  const status = await new Promise((resolve) => { const r = request({ host: "127.0.0.1", port: PORT, path: "/v1/local/info", headers: { host: "evil.example.com" } }, (res) => { res.resume(); resolve(res.statusCode); }); r.on("error", () => resolve(0)).end(); });
  check("another site pretending to be this computer (DNS rebinding) is refused", status === 403, status);
  check("no console or page errors", errors.length === 0, errors);
} catch (err) { check("local e2e run completed", false, String(err?.stack || err)); }
finally { await browser.close(); child.kill(); }

mkdirSync("review", { recursive: true });
writeFileSync("review/local-e2e.json", JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nLocal E2E: ${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
