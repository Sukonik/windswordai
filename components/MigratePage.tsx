"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useGateway } from "@/components/GatewayProvider";
import { LocalError, createLocalClient, explainReason, type ApplyResultView, type JobView, type PlanView } from "@/lib/gateway/local";

const fmtBytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const SHOWN = 200;

/** What happened to every file, with reasons, as a CSV. */
function downloadResults(r: ApplyResultView) {
  const cell = (v: string | number | null) => { let t = String(v ?? ""); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [["result", "original", "copied to", "reason"], ...r.rows.map((x) => [x.status, x.source_relative_path, x.destination_path, x.status === "success" || x.status === "not_approved" ? "" : explainReason(x.reason)])];
  const blob = new Blob([`${lines.map((l) => l.map(cell).join(",")).join("\n")}\n`], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "copy-results.csv"; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** A plain CSV of every planned file and every skipped item, so the counts can be checked against Finder or Explorer. */
function downloadList(plan: PlanView) {
  const cell = (v: string | number) => { let t = String(v); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [["status", "path", "copies to", "size_bytes", "note"], ...plan.rows.map((r) => ["to copy", r.from, `${r.to_folder ? `${r.to_folder}/` : ""}${r.to_name}`, r.size, ""]), ...plan.skipped.map((k) => ["skipped", k.path, "", "", k.reason])];
  const blob = new Blob([`${lines.map((l) => l.map(cell).join(",")).join("\n")}\n`], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `${plan.folder_name}-count-check.csv`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Migrate: copy a folder into another folder on this computer. Analyze first, approve, then copy. Originals are never changed. */
export function MigratePage() {
  const { status } = useGateway();
  const url = status.state === "connected" ? status.url : undefined;
  const client = useMemo(() => (url ? createLocalClient(url) : undefined), [url]);
  const [probe, setProbe] = useState<{ client: unknown; ok: boolean; app: boolean }>();
  const [quit, setQuit] = useState(false);
  const [source, setSource] = useState("");
  const [dest, setDest] = useState("");
  const [sort, setSort] = useState<"keep" | "by_type">("keep");
  const [rename, setRename] = useState<"keep" | "tidy">("keep");
  const [prefix, setPrefix] = useState("");
  const [busy, setBusy] = useState<"" | "analyze" | "copy" | "undo">("");
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [plan, setPlan] = useState<PlanView>();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [job, setJob] = useState<JobView>();
  const [result, setResult] = useState<ApplyResultView>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    if (!client) return;
    let live = true;
    client.info().then((i) => { if (live) setProbe({ client, ok: Boolean(i), app: Boolean(i?.app) }); });
    return () => { live = false; };
  }, [client]);
  // No gateway at all (the public demo) means no folder tools; otherwise wait for the probe.
  const available: "checking" | "yes" | "no" = status.state === "checking" ? "checking" : !client ? "no" : probe?.client === client ? (probe.ok ? "yes" : "no") : "checking";
  useEffect(() => () => clearTimeout(timer.current), []);

  const fail = (e: unknown) => setError(e instanceof LocalError ? e.message : "That didn’t work. Please try again.");

  async function choose(which: "source" | "dest") {
    if (!client) return;
    setError(undefined);
    try {
      const r = await client.pick(which === "source" ? "Choose the folder to copy" : "Choose where the copy should go");
      if ("path" in r) { (which === "source" ? setSource : setDest)(r.path); setPlan(undefined); setResult(undefined); }
      else if ("unavailable" in r) setNotice(`${r.unavailable} You can type the folder path instead.`);
    } catch (e) { fail(e); }
  }

  async function analyze() {
    if (!client) return;
    setBusy("analyze"); setError(undefined); setNotice(undefined); setResult(undefined); setJob(undefined);
    try {
      const check = await client.check(source, dest);
      if (!check.ok) { setError(check.message); setBusy(""); return; }
      const p = await client.plan(source, { sort, rename, prefix });
      setPlan(p); setExcluded(new Set());
    } catch (e) { fail(e); }
    setBusy("");
  }

  async function copy() {
    if (!client || !plan) return;
    setBusy("copy"); setError(undefined);
    try {
      const approved = await client.approve(plan.id, { rows: "all", exclude: [...excluded] });
      setPlan(approved);
      const { job: id } = await client.apply(plan.id, dest);
      const poll = async () => {
        try {
          const j = await client.job(id);
          setJob(j);
          if (j.state === "running") { timer.current = setTimeout(poll, 400); return; }
          if (j.state === "error") setError(j.error ?? "The copy stopped.");
          if (j.result) setResult(j.result);
          setBusy("");
        } catch (e) { fail(e); setBusy(""); }
      };
      void poll();
    } catch (e) { fail(e); setBusy(""); }
  }

  async function undo() {
    if (!client || !result) return;
    setBusy("undo"); setError(undefined);
    try {
      const r = await client.rollback(result.run_id, result.destination_folder);
      setNotice(`Removed ${r.rolled_back} copied file${r.rolled_back === 1 ? "" : "s"}.${r.skipped_changed ? ` ${r.skipped_changed} were changed after copying, so they were left alone.` : ""} Your original folder was never touched.`);
      setResult(undefined);
    } catch (e) { fail(e); }
    setBusy("");
  }

  const toCopy = plan ? plan.totals.files - excluded.size : 0;

  return (
    <section className="settings-page migrate" aria-labelledby="migrate-title">
      <header>
        <p className="eyebrow">Sword Blade</p>
        <h1 id="migrate-title">Migrate</h1>
        <p className="settings-lede">Copy a folder to a new place on this computer, optionally sorted and renamed. You review the plan first. Your original folder is never changed, moved or deleted, and nothing is overwritten.</p>
      </header>

      {available === "no" && (
        <div className="panel panel--notice" role="status">
          <h2>Folder tools need WindSwordAI Local</h2>
          <p>The public website can’t reach the folders on your computer. Download and open <strong>WindSwordAI Local</strong>: it runs privately on your machine and opens this same interface in your browser. Until the download is ready, developers can run <code>npm run start:local</code>.</p>
        </div>
      )}

      {available === "yes" && (
        <>
          <div className="panel migrate__form">
            <div className="field">
              <label htmlFor="mig-src">Folder to copy</label>
              <div className="migrate__pick">
                <input id="mig-src" value={source} onChange={(e) => { setSource(e.target.value); setPlan(undefined); }} placeholder="/Users/you/Documents/Smith Matter" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                <button type="button" className="btn" onClick={() => choose("source")}>Choose…</button>
              </div>
            </div>
            <div className="field">
              <label htmlFor="mig-dest">Copy it into this folder</label>
              <div className="migrate__pick">
                <input id="mig-dest" value={dest} onChange={(e) => { setDest(e.target.value); setPlan(undefined); }} placeholder="/Users/you/Documents/Archive" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                <button type="button" className="btn" onClick={() => choose("dest")}>Choose…</button>
              </div>
              <small>A new folder named after the original is created inside it.</small>
            </div>
            <div className="migrate__options">
              <div className="field"><label htmlFor="mig-sort">Sorting</label>
                <select id="mig-sort" value={sort} onChange={(e) => { setSort(e.target.value as "keep" | "by_type"); setPlan(undefined); }}>
                  <option value="keep">Keep the folder structure</option><option value="by_type">Group by document type</option>
                </select></div>
              <div className="field"><label htmlFor="mig-rename">File names</label>
                <select id="mig-rename" value={rename} onChange={(e) => { setRename(e.target.value as "keep" | "tidy"); setPlan(undefined); }}>
                  <option value="keep">Keep names as they are</option><option value="tidy">Tidy names (spaces, underscores)</option>
                </select></div>
              <div className="field"><label htmlFor="mig-prefix">Add to the start of names</label>
                <input id="mig-prefix" value={prefix} maxLength={40} onChange={(e) => { setPrefix(e.target.value); setPlan(undefined); }} placeholder="optional, e.g. 2026-" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></div>
            </div>
            <div className="btn-row"><button type="button" className="btn btn--primary btn--large" onClick={analyze} disabled={!source || !dest || busy !== ""}>{busy === "analyze" ? "Analyzing…" : "Analyze (nothing is copied yet)"}</button></div>
          </div>

          {error && <p className="form-error" role="alert">{error}</p>}
          {notice && <p className="sheet__note" role="status">{notice}</p>}

          {plan && !result && (
            <div className="panel">
              <h2>Plan: {plan.folder_name}</h2>
              <div className="migrate__count" role="group" aria-label="Count check">
                <p><strong>Count check</strong> · found {plan.totals.files + plan.skipped_count} item{plan.totals.files + plan.skipped_count === 1 ? "" : "s"} in {plan.totals.directories} folder{plan.totals.directories === 1 ? "" : "s"} ({fmtBytes(plan.totals.bytes)} of files)</p>
                <ul>
                  <li><strong>{plan.totals.files}</strong> file{plan.totals.files === 1 ? "" : "s"} ready to review below</li>
                  {Object.entries(plan.skipped_by_reason).map(([reason, n]) => <li key={reason}><strong>{n}</strong> skipped: {reason}</li>)}
                </ul>
                {plan.skipped_count > 0 && (
                  <details>
                    <summary>See every skipped item</summary>
                    <div className="migrate__table" role="region" aria-label="Skipped items" tabIndex={0}>
                      <table><thead><tr><th scope="col">Item</th><th scope="col">Why it was skipped</th></tr></thead>
                        <tbody>{plan.skipped.map((k) => <tr key={k.path}><td>{k.path}</td><td>{k.reason}</td></tr>)}</tbody></table>
                    </div>
                    {plan.skipped_count > plan.skipped.length && <p className="sheet__note">Showing the first {plan.skipped.length} of {plan.skipped_count}.</p>}
                  </details>
                )}
                <button type="button" className="link-button" onClick={() => downloadList(plan)}>Download the full list (CSV)</button>
              </div>
              <div className="migrate__table" role="region" aria-label="Files to copy" tabIndex={0}>
                <table>
                  <thead><tr><th scope="col">Copy</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Size</th></tr></thead>
                  <tbody>
                    {plan.rows.slice(0, SHOWN).map((r) => (
                      <tr key={r.id} className={excluded.has(r.id) ? "is-excluded" : undefined}>
                        <td><input type="checkbox" aria-label={`Copy ${r.from}`} checked={!excluded.has(r.id)} onChange={(e) => setExcluded((cur) => { const n = new Set(cur); if (e.target.checked) n.delete(r.id); else n.add(r.id); return n; })} /></td>
                        <td>{r.from}</td><td>{r.to_folder ? `${r.to_folder}/` : ""}{r.to_name}</td><td>{fmtBytes(r.size)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {plan.rows.length > SHOWN && <p className="sheet__note">Showing the first {SHOWN} of {plan.rows.length} files. Unchecking applies to the files shown; all others are copied.</p>}
              <div className="btn-row">
                <button type="button" className="btn btn--primary btn--large" onClick={copy} disabled={busy !== "" || toCopy <= 0}>{busy === "copy" ? "Copying…" : `Approve and copy ${toCopy} file${toCopy === 1 ? "" : "s"}`}</button>
              </div>
              {job && job.state === "running" && <div className="migrate__progress" role="progressbar" aria-valuemin={0} aria-valuemax={job.total} aria-valuenow={job.done}><div style={{ width: `${job.total ? (100 * job.done) / job.total : 0}%` }} /><span>{job.done} of {job.total}</span></div>}
            </div>
          )}

          {result && (
            <div className="panel">
              <h2>{result.failed || result.review ? "Copied, with some files to check" : "Copy finished ✓"}</h2>
              <ul className="migrate__summary">
                <li><strong>{result.copied}</strong> file{result.copied === 1 ? "" : "s"} copied and verified ({fmtBytes(result.bytes_copied)})</li>
                {result.review > 0 && <li><strong>{result.review}</strong> changed since Analyze, so they were not copied</li>}
                {result.failed > 0 && <li><strong>{result.failed}</strong> could not be copied</li>}
                {result.skipped_not_approved > 0 && <li><strong>{result.skipped_not_approved}</strong> not approved</li>}
              </ul>
              {result.rows.some((r) => r.status === "failed" || r.status === "review") && (
                <div className="migrate__table" role="region" aria-label="Files not copied" tabIndex={0}>
                  <table>
                    <thead><tr><th scope="col">File not copied</th><th scope="col">Why</th></tr></thead>
                    <tbody>{result.rows.filter((r) => r.status === "failed" || r.status === "review").map((r) => <tr key={r.id}><td>{r.source_relative_path}</td><td>{explainReason(r.reason)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
              <p className="sheet__note">New folder: <code>{result.destination_folder}</code><br />Your original folder was not changed.</p>
              <button type="button" className="link-button" onClick={() => downloadResults(result)}>Download what happened to every file (CSV)</button>
              <div className="btn-row"><button type="button" className="btn btn--danger" onClick={undo} disabled={busy !== ""}>{busy === "undo" ? "Removing…" : "Undo this copy"}</button></div>
            </div>
          )}
          {probe?.app && (
            <p className="sheet__note migrate__quit">
              {quit ? "WindSwordAI Local has closed. You can close this tab." : <>Finished for now? <button type="button" className="link-button" onClick={() => { void client?.quit().then(() => setQuit(true)).catch(() => setQuit(false)); }}>Quit WindSwordAI Local</button></>}
            </p>
          )}
        </>
      )}
    </section>
  );
}
