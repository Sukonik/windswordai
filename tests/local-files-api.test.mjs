import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../gateway/src/audit.ts";
import { AuthService } from "../gateway/src/auth.ts";
import { Gateway } from "../gateway/src/gateway.ts";
import { createHttpServer } from "../gateway/src/http.ts";
import { checkUserPath, createLocalFilesApi } from "../gateway/src/local-files/api.ts";
import { OAuthManager } from "../gateway/src/oauth.ts";
import { createDefaultRegistry } from "../gateway/src/providers/index.ts";
import { MemoryConnectionStore, MemorySecretStore } from "../gateway/src/stores.ts";

async function world({ authRequired = false } = {}) {
  const base = mkdtempSync(join(tmpdir(), "ws-local-api-"));
  const src = join(base, "Parent A", "Smith Matter"), dest = join(base, "Parent B");
  mkdirSync(join(src, "Pleadings"), { recursive: true }); mkdirSync(dest, { recursive: true });
  writeFileSync(join(src, "a.pdf"), "a bytes"); writeFileSync(join(src, "Pleadings", "b.docx"), "b bytes");
  const lines = [];
  const audit = new AuditLog((l) => lines.push(l));
  const auth = new AuthService({ mode: authRequired ? "required" : "off", audit });
  const gateway = new Gateway({ registry: createDefaultRegistry(), oauth: new OAuthManager({ configs: {} }), secrets: new MemorySecretStore(), connections: new MemoryConnectionStore(), audit });
  const local = createLocalFilesApi({ stateDir: base, audit, picker: async (t) => ({ path: `${t}` }) });
  const server = createHttpServer({ gateway, auth, local, host: "127.0.0.1", port: 0 });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const call = (method, path, body, { csrf, headers: extra } = {}) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : undefined;
    const headers = { host: `localhost:${port}`, ...(csrf ? { "x-csrf-token": csrf } : {}), ...(extra ?? {}), ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) };
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => { let t = ""; res.on("data", (c) => (t += c)); res.on("end", () => resolve({ status: res.statusCode, json: (() => { try { return JSON.parse(t); } catch { return undefined; } })(), text: t })); });
    req.on("error", reject); req.end(data);
  });
  const csrf = async () => (await call("GET", "/v1/local/info")).json.csrfToken;
  return { base, src, dest, call, csrf, lines, close: () => server.close() };
}
const waitJob = async (w, id) => { for (let i = 0; i < 100; i++) { const j = (await w.call("GET", `/v1/local/jobs/${id}`)).json; if (j.state !== "running") return j; await new Promise((r) => setTimeout(r, 20)); } throw new Error("job timeout"); };

test("end to end through the API: analyze, approve, apply, progress, result; the original is untouched", async (t) => {
  const w = await world(); t.after(w.close);
  const c = await w.csrf();
  const plan = await w.call("POST", "/v1/local/plan", { source: w.src, sort: "keep" }, { csrf: c });
  assert.equal(plan.status, 200);
  assert.equal(plan.json.totals.files, 2);
  assert.deepEqual(plan.json.skipped_by_reason, {}, "nothing skipped in this folder");
  assert.equal(plan.json.skipped_count, 0);
  assert.deepEqual(plan.json.approval, { pending: 2, approved: 0, excluded: 0 });
  assert.equal(existsSync(join(w.dest, "Smith Matter")), false, "analyze creates nothing at the destination");

  const refused = await w.call("POST", `/v1/local/plans/${plan.json.id}/apply`, { destination: w.dest }, { csrf: c });
  assert.equal(refused.status, 400);
  assert.match(refused.json.error.message, /Approve at least one/);

  const approved = await w.call("POST", `/v1/local/plans/${plan.json.id}/approve`, { rows: "all" }, { csrf: c });
  assert.deepEqual(approved.json.approval, { pending: 0, approved: 2, excluded: 0 });
  const started = await w.call("POST", `/v1/local/plans/${plan.json.id}/apply`, { destination: w.dest }, { csrf: c });
  assert.equal(started.status, 202);
  const job = await waitJob(w, started.json.job);
  assert.equal(job.state, "done");
  assert.equal(job.result.copied, 2);
  assert.equal(readFileSync(join(w.dest, "Smith Matter", "Pleadings", "b.docx"), "utf8"), "b bytes");
  assert.equal(readFileSync(join(w.src, "a.pdf"), "utf8"), "a bytes", "source intact");

  const rb = await w.call("POST", `/v1/local/runs/${job.result.run_id}/rollback`, { destination_folder: job.result.destination_folder }, { csrf: c });
  assert.equal(rb.json.rolled_back, 2);
  assert.ok(existsSync(join(w.src, "a.pdf")));
  assert.match(w.lines.join("\n"), /files\.plan/);
  assert.ok(!w.lines.join("\n").includes(w.src), "audit lines never contain file paths");
});

test("it only works from this computer: foreign Host (DNS rebinding) and proxy headers are refused", async (t) => {
  const w = await world(); t.after(w.close);
  assert.equal((await w.call("GET", "/v1/local/info", undefined, { headers: { host: "evil.example.com" } })).status, 403);
  assert.equal((await w.call("GET", "/v1/local/info", undefined, { headers: { "x-forwarded-for": "203.0.113.5" } })).status, 403);
  assert.equal((await w.call("GET", "/v1/local/info")).status, 200);
});

test("state-changing calls need the CSRF token and a same-origin request", async (t) => {
  const w = await world(); t.after(w.close);
  const body = { source: w.src };
  assert.equal((await w.call("POST", "/v1/local/plan", body)).status, 403);
  assert.equal((await w.call("POST", "/v1/local/plan", body, { csrf: "guess" })).status, 403);
  assert.equal((await w.call("POST", "/v1/local/plan", body, { csrf: await w.csrf(), headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await w.call("POST", "/v1/local/plan", body, { csrf: await w.csrf() })).status, 200);
});

test("unsafe or unclear paths are refused: relative, system folders, nested destination, missing source", async (t) => {
  const w = await world(); t.after(w.close);
  const c = await w.csrf();
  assert.ok("error" in checkUserPath("relative/path", "source"));
  for (const p of ["/", "/System/Library", "/usr/bin", "/etc"]) assert.ok("error" in checkUserPath(p, "destination") || process.platform === "win32", p);
  const check = (source, destination) => w.call("POST", "/v1/local/check", { source, destination }, { csrf: c }).then((r) => r.json);
  assert.equal((await check(w.src, w.dest)).ok, true);
  assert.match((await check(w.src, join(w.src, "Pleadings"))).message, /nested inside the source/);
  assert.match((await check(w.src, w.src)).message, /nested inside the source/, "copying a folder into itself");
  assert.equal((await check(w.src, join(w.base, "Parent A"))).ok, false, "copying a folder back into its own parent would merge with it");
  assert.match((await check(join(w.base, "nope"), w.dest)).message, /does not exist/);
  assert.equal((await w.call("POST", "/v1/local/plan", { source: join(w.base, "nope") }, { csrf: c })).status, 400);
  const plan = (await w.call("POST", "/v1/local/plan", { source: w.src }, { csrf: c })).json;
  await w.call("POST", `/v1/local/plans/${plan.id}/approve`, { rows: "all" }, { csrf: c });
  assert.equal((await w.call("POST", `/v1/local/plans/${plan.id}/apply`, { destination: join(w.src, "Pleadings") }, { csrf: c })).status, 400);
  assert.equal((await w.call("POST", `/v1/local/plans/${plan.id}/apply`, { destination: "/usr/local" }, { csrf: c })).status, 400);
});

test("the native folder chooser is reachable through the API (stubbed here)", async (t) => {
  const w = await world(); t.after(w.close);
  const r = await w.call("POST", "/v1/local/pick-folder", { title: "Choose a source" }, { csrf: await w.csrf() });
  assert.deepEqual(r.json, { path: "Choose a source" });
});

test("folder tools are switched off when hosted sign-in is required", async (t) => {
  const w = await world({ authRequired: true }); t.after(w.close);
  const r = await w.call("GET", "/v1/local/info");
  assert.notEqual(r.status, 200);
  assert.ok(!r.text.includes("csrfToken"));
});

test("the count check names every skipped item and why, so the totals can be reconciled", async (t) => {
  const w = await world(); t.after(w.close);
  writeFileSync(join(w.src, ".DS_Store"), "junk"); writeFileSync(join(w.src, "Thumbs.db"), "junk");
  symlinkSync(join(w.src, "a.pdf"), join(w.src, "alias.pdf"));
  const plan = (await w.call("POST", "/v1/local/plan", { source: w.src }, { csrf: await w.csrf() })).json;
  assert.equal(plan.totals.files + plan.skipped_count, 5, "files + skipped = everything found");
  assert.deepEqual(plan.skipped_by_reason, { "operating system file": 2, "shortcut/symlink: not followed": 1 });
  assert.deepEqual(plan.skipped.map((k) => k.path).sort(), [".DS_Store", "Thumbs.db", "alias.pdf"]);
});

test("a file that cannot be copied is reported with its path and a reason, and everything else still copies", async (t) => {
  const { explainReason } = await import("../lib/gateway/local.ts");
  const w = await world(); t.after(w.close);
  // A destination parent deep enough that the longest file name pushes the new path over the 240-character safety limit.
  let deep = w.dest; while (deep.length < 150) deep = join(deep, "a-long-folder-name-for-testing");
  mkdirSync(deep, { recursive: true });
  const longName = `${"x".repeat(120)}.pdf`;
  writeFileSync(join(w.src, longName), "long");
  const c = await w.csrf();
  const plan = (await w.call("POST", "/v1/local/plan", { source: w.src }, { csrf: c })).json;
  await w.call("POST", `/v1/local/plans/${plan.id}/approve`, { rows: "all" }, { csrf: c });
  const started = await w.call("POST", `/v1/local/plans/${plan.id}/apply`, { destination: deep }, { csrf: c });
  const job = await waitJob(w, started.json.job);
  assert.equal(job.state, "done");
  assert.equal(job.result.copied, 2, "the short files still copy");
  assert.equal(job.result.failed, 1);
  const bad = job.result.rows.find((r) => r.status === "failed");
  assert.equal(bad.source_relative_path, longName);
  assert.equal(bad.reason, "path_too_long");
  assert.match(explainReason(bad.reason), /too long \(over 240 characters\)/);
  assert.match(explainReason("source_unreadable"), /System Settings/);
  assert.match(explainReason("weird new reason"), /weird new reason/);
});
