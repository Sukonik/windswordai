"use client";

import { useRef } from "react";
import { asset } from "@/lib/assets";
import catalog from "@/lib/versions.json";

const REPO = "https://github.com/Sukonik/windswordai";

interface VersionEntry {
  id: string;
  version: string;
  name: string;
  date: string;
  commit: string;
  pr?: number;
  summary: string;
  highlights: string[];
  screenshots: string[];
  /** Folder under /public/versions holding the screenshots. */
  dir?: string;
}

const versions = catalog.versions as VersionEntry[];

function Gallery({ entry }: { entry: VersionEntry }) {
  const strip = useRef<HTMLDivElement>(null);
  if (!entry.screenshots.length) return null;
  const scroll = (dir: number) => {
    const el = strip.current;
    if (el) el.scrollBy({ left: el.clientWidth * 0.8 * dir, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };
  return (
    <>
      <div className="versions__strip" ref={strip} tabIndex={0} aria-label={`${entry.version} screenshots`}>
        {entry.screenshots.map((file) => {
          const src = asset(`/versions/${entry.dir ?? entry.id}/${file}`);
          return (
            <a key={file} href={src} target="_blank" rel="noreferrer noopener">
              {/* eslint-disable-next-line @next/next/no-img-element -- static export, fixed screenshots */}
              <img src={src} alt={`${entry.version}: ${file.replace(/\.\w+$/, "").replace(/[-_]/g, " ")}`} loading="lazy" />
            </a>
          );
        })}
      </div>
      <div className="versions__nav">
        <button type="button" className="icon-button" onClick={() => scroll(-1)} aria-label="Previous screenshots">‹</button>
        <button type="button" className="icon-button" onClick={() => scroll(1)} aria-label="Next screenshots">›</button>
      </div>
    </>
  );
}

/** The release ledger: newest first, each entry linked to its pull request and exact source commit. */
export function VersionsPage() {
  return (
    <section className="settings-page versions" aria-labelledby="versions-title">
      <header>
        <p className="eyebrow">Progress</p>
        <h1 id="versions-title">Versions</h1>
        <p className="settings-lede">Every WindSwordAI release, newest first, with what changed and what it looked like. Each links to the exact source.</p>
      </header>
      {versions.map((v, i) => (
        <article key={v.id} className={i === 0 ? "provider-card versions__card versions__card--latest" : "provider-card versions__card"} id={v.id} aria-label={`${v.version} ${v.name}`}>
          <div className="versions__top">
            <div>
              <span className={i === 0 ? "badge badge--ok" : "badge"}><i aria-hidden="true" />{i === 0 ? "Latest" : "Archived"}</span>
              <span className="versions__meta">{v.date} · commit {v.commit}</span>
              <h2>{v.version} · {v.name}</h2>
            </div>
            <div className="provider-card__action">
              {i === 0 && <a className="btn btn--primary" href={asset("/chat/")}>Open the app</a>}
              {v.pr && <a className="btn" href={`${REPO}/pull/${v.pr}`} target="_blank" rel="noreferrer noopener">Pull request</a>}
              <a className="btn" href={`${REPO}/tree/${v.commit}`} target="_blank" rel="noreferrer noopener">Source</a>
            </div>
          </div>
          <p className="versions__summary">{v.summary}</p>
          <ul className="versions__list">{v.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
          <Gallery entry={v} />
        </article>
      ))}
      <p className="sheet__note">Older versions are not playable copies yet; each entry links to its exact commit. Frozen, playable snapshots are planned.</p>
    </section>
  );
}
