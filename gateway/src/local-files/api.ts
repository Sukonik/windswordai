// Local files API: the browser UI drives folder copies on the machine the gateway runs on (BBAI's local model:
// local backend + browser interface). Available ONLY from this computer: loopback socket, localhost Host header
// (stops DNS rebinding), a same-origin Origin check, and a per-process CSRF token that a different website cannot read.
// It is never enabled when sign-in is required (hosted mode).
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { homedir, platform } from "node:os";
import { isAbsolute, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AuditLog } from "../audit.ts";
import { CrabTracker } from "../files/crab.ts";
import { applyFolderCopy, approveRows, checkCopyTarget, excludeRows, planFolderCopy, type ApplyResult, type Plan, type PlanOptions } from "../files/folder-copy.ts";
import { pickFolder, type PickResult } from "./picker.ts";

export interface LocalApiOptions {
  stateDir: string;
  audit?: AuditLog;
  /** Origins allowed to call this API in addition to the page's own origin (e.g. the dev server). */
  allowedOrigins?: string[];
  /** Test hook. */
  picker?: (title: string) => Promise<PickResult>;
  /** Running as the downloadable app: the page may offer a Quit button. */
  appMode?: boolean;
  onQuit?: () => void;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const SYSTEM_DIRS = ["/", "/System", "/Library", "/usr", "/bin", "/sbin", "/etc", "/var", "/private", "/dev", "/proc", "/sys"];
const MAX_ROWS_SENT = 20_000;

export function isLocalRequest(req: IncomingMessage): boolean {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "")) return false;
  for (const h of ["x-forwarded-for", "x-forwarded-host", "x-real-ip", "forwarded", "via"]) if (req.headers[h]) return false;
  return LOCAL_HOSTS.has(String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase());
}

const safeEqual = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
function send(res: ServerResponse, status: number, body: unknown) { res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" }); res.end(JSON.stringify(body)); }
const fail = (res: ServerResponse, status: number, code: string, message: string) => send(res, status, { error: { code, message } });

async function readJson(req: IncomingMessage, limit = 2_000_000): Promise<Record<string, unknown>> {
  let size = 0; const chunks: Buffer[] = [];
  for await (const c of req) { size += (c as Buffer).length; if (size > limit) throw new Error("too large"); chunks.push(c as Buffer); }
  try { const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); return v && typeof v === "object" ? v : {}; } catch { throw new Error("bad json"); }
}

/** Reject relative paths and obvious system folders as a destination or source. */
export function checkUserPath(p: unknown, what: string): { path: string } | { error: string } {
  if (typeof p !== "string" || !p.trim()) return { error: `Choose a ${what} folder.` };
  const raw = p.trim().replace(/^~(?=$|[\\/])/, homedir());
  if (!isAbsolute(raw)) return { error: `The ${what} folder must be a full path.` };
  const abs = resolve(raw);
  const norm = platform() === "win32" ? abs.toLowerCase() : abs;
  if (platform() === "win32" ? /^[a-z]:\\?$/.test(norm) || /^[a-z]:\\windows(\\|$)/.test(norm) : SYSTEM_DIRS.some((d) => norm === d || (d !== "/" && norm.startsWith(`${d}/`)))) return { error: `The ${what} folder can't be a system folder.` };
  return { path: abs };
}

interface Job { id: string; kind: "apply"; state: "running" | "done" | "error"; done: number; total: number; current: string; result?: ApplyResult; error?: string }

export function createLocalFilesApi(opts: LocalApiOptions) {
  const csrf = randomBytes(24).toString("base64url");
  const tracker = new CrabTracker(`${opts.stateDir}/crab_trail.jsonl`);
  const plans = new Map<string, Plan>();
  const jobs = new Map<string, Job>();
  const allowed = new Set(opts.allowedOrigins ?? []);
  const pick = opts.picker ?? pickFolder;

  const skippedByReason = (plan: Plan) => {
    const out: Record<string, number> = {};
    for (const k of plan.skipped) { const r = k.reason.startsWith("unreadable folder") ? "unreadable folder" : k.reason; out[r] = (out[r] ?? 0) + 1; }
    return out;
  };
  const summary = (id: string, plan: Plan) => {
    const by = { pending: 0, approved: 0, excluded: 0 };
    for (const r of plan.rows) by[r.approval_status]++;
    return { id, source_root: plan.source_root, folder_name: plan.folder_name, options: plan.options, totals: plan.totals, approval: by, skipped: plan.skipped.slice(0, 5000), skipped_count: plan.skipped.length, skipped_by_reason: skippedByReason(plan), rows_truncated: plan.rows.length > MAX_ROWS_SENT, rows: plan.rows.slice(0, MAX_ROWS_SENT).map((r) => ({ id: r.id, from: r.source_relative_path, to_folder: r.suggested_folder, to_name: r.suggested_filename, size: r.size, status: r.approval_status })) };
  };

  const handle = async function handle(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
    if (!pathname.startsWith("/v1/local/")) return false;
    if (!isLocalRequest(req)) return fail(res, 403, "local_only", "Folder tools only work in WindSwordAI Local, on this computer."), true;
    const route = pathname.slice("/v1/local/".length).replace(/\/+$/, "");
    const method = req.method ?? "GET";
    try {
      if (route === "info" && method === "GET") return send(res, 200, { available: true, platform: platform(), home: homedir(), csrfToken: csrf, app: Boolean(opts.appMode) }), true;
      if (method !== "GET") {
        const origin = req.headers.origin;
        const sameOrigin = origin === `http://${req.headers.host}`;
        if (origin && !sameOrigin && !allowed.has(origin)) return fail(res, 403, "bad_origin", "Request origin not allowed."), true;
        if (!safeEqual(String(req.headers["x-csrf-token"] ?? ""), csrf)) return fail(res, 403, "csrf", "Please reload the page and try again."), true;
      }
      if (route === "quit" && method === "POST") {
        if (!opts.appMode || !opts.onQuit) return fail(res, 400, "not_app", "Quit is only available in the WindSwordAI Local app."), true;
        send(res, 200, { ok: true });
        setTimeout(() => opts.onQuit?.(), 200);
        return true;
      }
      if (route === "pick-folder" && method === "POST") {
        const body = await readJson(req);
        const title = typeof body.title === "string" ? body.title.slice(0, 120) : "Select a folder";
        return send(res, 200, await pick(title)), true;
      }
      if (route === "check" && method === "POST") {
        const b = await readJson(req);
        const s = checkUserPath(b.source, "source"), d = checkUserPath(b.destination, "destination");
        if ("error" in s) return send(res, 200, { ok: false, message: s.error }), true;
        if ("error" in d) return send(res, 200, { ok: false, message: d.error }), true;
        const problem = checkCopyTarget(s.path, d.path);
        return send(res, 200, problem ? { ok: false, message: problem[0].toUpperCase() + problem.slice(1) + "." } : { ok: true }), true;
      }
      if (route === "plan" && method === "POST") {
        const b = await readJson(req);
        const s = checkUserPath(b.source, "source");
        if ("error" in s) return fail(res, 400, "bad_path", s.error), true;
        if (!existsSync(s.path) || !statSync(s.path).isDirectory()) return fail(res, 400, "bad_path", "That source folder doesn't exist."), true;
        const o: PlanOptions = { sort: b.sort === "by_type" ? "by_type" : "keep", rename: b.rename === "tidy" ? "tidy" : "keep", prefix: typeof b.prefix === "string" ? b.prefix.slice(0, 40) : "" };
        const plan = await planFolderCopy(s.path, o, tracker);
        const id = `plan_${randomBytes(6).toString("hex")}`;
        plans.set(id, plan);
        opts.audit?.record({ type: "files.plan", counts: { messages: 0, promptChars: 0, attachments: plan.totals.files } });
        return send(res, 200, summary(id, plan)), true;
      }
      const m = route.match(/^plans\/(plan_[0-9a-f]+)\/(approve|apply)$/);
      if (m && method === "POST") {
        const plan = plans.get(m[1]);
        if (!plan) return fail(res, 404, "no_plan", "That plan expired. Analyze the folder again."), true;
        const b = await readJson(req);
        if (m[2] === "approve") {
          let next = plan;
          if (Array.isArray(b.exclude)) next = excludeRows(next, b.exclude.filter((x): x is string => typeof x === "string"));
          if (b.rows === "all" || Array.isArray(b.rows)) next = approveRows(next, b.rows === "all" ? "all" : (b.rows as unknown[]).filter((x): x is string => typeof x === "string"));
          plans.set(m[1], next);
          return send(res, 200, summary(m[1], next)), true;
        }
        const d = checkUserPath(b.destination, "destination");
        if ("error" in d) return fail(res, 400, "bad_path", d.error), true;
        const problem = checkCopyTarget(plan.source_root, d.path);
        if (problem) return fail(res, 400, "unsafe", problem[0].toUpperCase() + problem.slice(1) + "."), true;
        if (!plan.rows.some((r) => r.approval_status === "approved")) return fail(res, 400, "nothing_approved", "Approve at least one file first. Nothing is copied until you approve."), true;
        const job: Job = { id: `job_${randomBytes(6).toString("hex")}`, kind: "apply", state: "running", done: 0, total: plan.rows.length, current: "" };
        jobs.set(job.id, job);
        void applyFolderCopy(plan, d.path, tracker, { onProgress: (done, total, current) => { job.done = done; job.total = total; job.current = current; } })
          .then((r) => { job.result = r; job.state = "done"; opts.audit?.record({ type: "files.apply", counts: { messages: 0, promptChars: 0, attachments: r.copied } }); })
          .catch((e: Error) => { job.state = "error"; job.error = e.message; });
        return send(res, 202, { job: job.id }), true;
      }
      const j = route.match(/^jobs\/(job_[0-9a-f]+)$/);
      if (j && method === "GET") {
        const job = jobs.get(j[1]);
        return job ? send(res, 200, job) : fail(res, 404, "no_job", "Unknown job."), true;
      }
      const rb = route.match(/^runs\/(run_[0-9a-z_]+)\/rollback$/);
      if (rb && method === "POST") {
        const b = await readJson(req);
        const d = checkUserPath(b.destination_folder, "destination");
        if ("error" in d) return fail(res, 400, "bad_path", d.error), true;
        const r = await tracker.rollbackRun(rb[1], d.path);
        return send(res, 200, { rolled_back: r.rolledBack, skipped_changed: r.skippedChanged, skipped_missing: r.skippedMissing }), true;
      }
      return fail(res, 404, "not_found", "Not found."), true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      return fail(res, 400, "failed", message.length > 300 ? "Something went wrong." : message), true;
    }
  };
  /** True while a copy is running, so the app never shuts itself down mid-copy. */
  return Object.assign(handle, { busy: () => [...jobs.values()].some((j) => j.state === "running") });
}
