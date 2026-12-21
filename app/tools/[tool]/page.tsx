import Link from "next/link";
import { notFound } from "next/navigation";
import { plannedTools, toolBySlug } from "@/lib/blade-tools";

export function generateStaticParams() {
  return plannedTools().map((t) => ({ tool: t.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ tool: string }> }) {
  const tool = toolBySlug((await params).tool);
  return { title: `${tool?.name ?? "Tool"} · WindSwordAI` };
}

export default async function Page({ params }: { params: Promise<{ tool: string }> }) {
  const tool = toolBySlug((await params).tool);
  if (!tool || tool.status !== "soon") notFound();
  return (
    <section className="settings-page" aria-labelledby="tool-title">
      <header>
        <p className="eyebrow">Sword Blade · coming soon</p>
        <h1 id="tool-title">{tool.emoji ? `${tool.emoji} ` : ""}{tool.name}</h1>
        <p className="settings-lede">{tool.blurb}</p>
      </header>
      <div className="panel">
        <h2>Coming from BlackBowAI</h2>
        <p>{tool.fromBbai}</p>
        <p className="sheet__note">It will work with local files and local AI first, with online AI as an option you control.</p>
        <div className="btn-row">
          <Link className="btn btn--primary" href="/sword-blade">Back to Sword Blade</Link>
          <Link className="btn" href="/migrate">Open Migrate</Link>
        </div>
      </div>
    </section>
  );
}
