// Browser client for the local folder tools (WindSwordAI Local). Talks only to the gateway on this computer.
export interface LocalInfo { available: true; platform: string; home: string; csrfToken: string; /** True in the downloadable app, which can be quit from the page. */ app?: boolean }
export interface PlanRowView { id: string; from: string; to_folder: string; to_name: string; size: number; status: "pending" | "approved" | "excluded" }
export interface PlanView {
  id: string; source_root: string; folder_name: string; options: { sort: "keep" | "by_type"; rename: "keep" | "tidy"; prefix: string };
  totals: { files: number; bytes: number; directories: number }; approval: { pending: number; approved: number; excluded: number };
  skipped: { path: string; reason: string }[]; skipped_count: number; skipped_by_reason: Record<string, number>; rows_truncated: boolean; rows: PlanRowView[];
}
export interface ApplyResultView { run_id: string; destination_folder: string; copied: number; skipped_not_approved: number; review: number; failed: number; bytes_copied: number; rows: { id: string; source_relative_path: string; status: string; reason: string; destination_path: string | null }[] }
export interface JobView { id: string; state: "running" | "done" | "error"; done: number; total: number; current: string; result?: ApplyResultView; error?: string }
export type PickResult = { path: string } | { cancelled: true } | { unavailable: string };

export class LocalError extends Error {}

export function createLocalClient(baseUrl: string) {
  const base = baseUrl.replace(/\/+$/, "");
  let csrf = "";
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, { method, headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(csrf ? { "x-csrf-token": csrf } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new LocalError(json?.error?.message ?? "That didn’t work. Please try again.");
    return json as T;
  }
  return {
    async info(): Promise<LocalInfo | undefined> {
      try { const res = await fetch(`${base}/v1/local/info`); if (!res.ok) return undefined; const info = (await res.json()) as LocalInfo; csrf = info.csrfToken; return info; } catch { return undefined; }
    },
    quit: () => call<{ ok: true }>("POST", "/v1/local/quit", {}),
    pick: (title: string) => call<PickResult>("POST", "/v1/local/pick-folder", { title }),
    check: (source: string, destination: string) => call<{ ok: boolean; message?: string }>("POST", "/v1/local/check", { source, destination }),
    plan: (source: string, o: { sort: string; rename: string; prefix: string }) => call<PlanView>("POST", "/v1/local/plan", { source, ...o }),
    approve: (id: string, body: { rows?: "all" | string[]; exclude?: string[] }) => call<PlanView>("POST", `/v1/local/plans/${id}/approve`, body),
    apply: (id: string, destination: string) => call<{ job: string }>("POST", `/v1/local/plans/${id}/apply`, { destination }),
    job: (id: string) => call<JobView>("GET", `/v1/local/jobs/${id}`),
    rollback: (runId: string, destinationFolder: string) => call<{ rolled_back: number; skipped_changed: number; skipped_missing: number }>("POST", `/v1/local/runs/${runId}/rollback`, { destination_folder: destinationFolder }),
  };
}

/** Plain-words reasons for a file that was not copied. The raw reason is kept for anything unrecognised. */
export function explainReason(reason: string): string {
  if (reason === "path_too_long") return "The new file path would be too long (over 240 characters). Choose a destination closer to the top of a drive, or shorten the folder or file names.";
  if (reason === "source_unreadable") return "The original could not be read. On a Mac, allow WindSwordAI Local under System Settings, Privacy & Security, Files and Folders (or Full Disk Access), then try again.";
  if (reason === "source_missing") return "The original disappeared before it could be copied.";
  if (reason === "source_changed_since_analyze") return "The original changed after Analyze, so it was not copied. Analyze again to include the new version.";
  if (reason.startsWith("destination_escapes_approved_root")) return "Blocked for safety: the new location would be outside the destination folder.";
  if (reason.startsWith("destination not writable")) return "The destination folder could not be written to. Check its permissions.";
  if (reason.startsWith("insufficient free space")) return "There is not enough free space at the destination.";
  if (reason.startsWith("verification failed")) return "The copy did not match the original, so it was removed. Nothing bad was left behind; try this file again.";
  return reason ? `Could not be copied: ${reason}` : "Could not be copied.";
}
