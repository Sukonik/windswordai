import Link from "next/link";
import { Icon } from "@/components/Icon";
import { BLADE_ENGINES, BLADE_GROUPS, BLADE_TOOLS, type BladeTool } from "@/lib/blade-tools";

function Glyph({ tool }: { tool: Pick<BladeTool, "emoji" | "icon"> }) {
  return <span className="blade__glyph" aria-hidden="true">{tool.emoji ?? <Icon name={tool.icon ?? "spark"} size={22} />}</span>;
}

/** The application dashboard: fast travel to every tool. Ready tools open; planned ones explain what is coming. */
export function SwordBlade() {
  return (
    <section className="settings-page blade" aria-labelledby="blade-title">
      <header>
        <p className="eyebrow">Sword Blade</p>
        <h1 id="blade-title">Your tools</h1>
        <p className="settings-lede">Everything WindSwordAI can do with your files, one tap away. Works with local files and local AI; online AI is a choice you control.</p>
      </header>

      {BLADE_GROUPS.map((group) => (
        <div key={group} className="blade__group">
          <h2 className="blade__label">{group}</h2>
          <div className="blade__grid">
            {BLADE_TOOLS.filter((t) => t.group === group).map((t) => (
              <Link key={t.slug} href={t.href} className={t.status === "ready" ? "blade__tile" : "blade__tile blade__tile--soon"} aria-label={`${t.name}${t.status === "soon" ? " (coming soon)" : ""}`}>
                <Glyph tool={t} />
                <span className="blade__text">
                  <strong>{t.name}</strong>
                  <small>{t.blurb}</small>
                </span>
                <span className={t.status === "ready" ? "badge badge--ok" : "badge"}><i aria-hidden="true" />{t.status === "ready" ? "Ready" : "Coming soon"}</span>
              </Link>
            ))}
          </div>
        </div>
      ))}

      <div className="blade__group">
        <h2 className="blade__label">Under the blade</h2>
        <div className="panel blade__engines">
          {BLADE_ENGINES.map((e) => (
            <div key={e.short} className="blade__engine">
              <span className="blade__glyph" aria-hidden="true">{e.emoji}</span>
              <span><strong>{e.name} <small>({e.short})</small></strong><small>{e.does}</small></span>
              <span className={e.status === "ready" ? "badge badge--ok" : "badge"}><i aria-hidden="true" />{e.status === "ready" ? "Ready" : "Coming soon"}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
