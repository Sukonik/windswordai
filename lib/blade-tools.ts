// Sword Blade: the application dashboard. One catalog drives the dashboard tiles, the sidebar sections and the
// "coming soon" pages, so a tool graduates from "soon" to "ready" by changing one line here.
// Radar (BBAI) is intentionally not carried over.

export type ToolStatus = "ready" | "soon";
export type ToolGroup = "Work" | "File prep" | "Library" | "Intelligence";

export interface BladeTool {
  slug: string;
  name: string;
  group: ToolGroup;
  /** Where the tool lives. Ready tools have their own page; planned ones use /tools/<slug>. */
  href: string;
  /** A short, plain description of what it does for you. */
  blurb: string;
  status: ToolStatus;
  /** Sidebar/tile glyph: an animal for the named BBAI tools, otherwise one of the app's own icons. */
  emoji?: string;
  icon?: string;
  /** What it brings over from BlackBowAI, shown on the planned-tool page. */
  fromBbai?: string;
}

export const BLADE_TOOLS: BladeTool[] = [
  { slug: "migrate", name: "Migrate", group: "Work", href: "/migrate", status: "ready", icon: "folder", blurb: "Copy a folder to a new place, sorted and renamed if you like. Originals are never changed.", fromBbai: "Crab Tracker verified copy, folder safety, approve-first Analyze and Apply." },
  { slug: "review", name: "Review", group: "Work", href: "/tools/review", status: "soon", icon: "check", blurb: "Look over what the sorter decided, then approve, hold, correct or exclude each file.", fromBbai: "The review queue: only human-approved rows move forward; flags are advisory." },
  { slug: "create", name: "Create", group: "Work", href: "/tools/create", status: "soon", icon: "download", blurb: "Make Clio-ready files: matters and contacts as JSON, CSV or Excel.", fromBbai: "Matter and contact store and platform exports (already ported; the screen is next)." },
  { slug: "fox", name: "Fox", group: "Intelligence", href: "/tools/fox", status: "soon", emoji: "🦊", blurb: "Ask questions about your own files, with the source folders always visible.", fromBbai: "File-grounded search and assistant workflows with a visible source scope." },
  { slug: "assistant", name: "Assistant", group: "Intelligence", href: "/chat", status: "ready", icon: "chat", blurb: "Chat with local or online AI. Secure Local keeps protected material on this computer." },
  { slug: "gecko", name: "Gecko Check", group: "File prep", href: "/tools/gecko", status: "soon", emoji: "🦎", blurb: "Check files for problems before sorting: unreadable, locked or damaged.", fromBbai: "Compatibility, readability, encryption and recovery checks." },
  { slug: "shark", name: "Shark OCR", group: "File prep", href: "/tools/shark", status: "soon", emoji: "🦈", blurb: "Turn scans and image-only documents into searchable text.", fromBbai: "OCR recovery with Swordfish Speed: native text first, deep OCR only when needed." },
  { slug: "badger", name: "Badger Repair", group: "File prep", href: "/tools/badger", status: "soon", emoji: "🦡", blurb: "Repair damaged files on a copy, never the original.", fromBbai: "Bounded structural repair that never modifies the original." },
  { slug: "library", name: "Your Library", group: "Library", href: "/tools/library", status: "soon", icon: "folder", blurb: "Everything you have analyzed and copied, in one place.", fromBbai: "The library of analyzed files and runs." },
  { slug: "search", name: "Search", group: "Library", href: "/tools/search", status: "soon", icon: "search", blurb: "Find files by name, tag, matter or content.", fromBbai: "Search over the local index." },
  { slug: "owl", name: "Owl Viewer", group: "Library", href: "/tools/owl", status: "soon", emoji: "🦉", blurb: "Open local documents, recovered text and citations right in the app.", fromBbai: "Local document viewer with recovered text and document actions." },
];

export const BLADE_GROUPS: ToolGroup[] = ["Work", "Intelligence", "File prep", "Library"];

/** The engines behind the tools. They are not pages; the dashboard shows what each is responsible for. */
export const BLADE_ENGINES = [
  { emoji: "🐦", name: "Sea Tern Model", short: "STM", does: "Decides where a document belongs: rules, local AI, evidence, similarity and Migration DNA.", status: "soon" as ToolStatus },
  { emoji: "🦀", name: "Crab Tracker Tool", short: "CTT", does: "Records what happened and owns the only verified destination-copy path.", status: "ready" as ToolStatus },
  { emoji: "⚔️", name: "Swordfish Speed", short: "SFS", does: "Finds the fastest safe way to read a file and avoids unneeded OCR.", status: "soon" as ToolStatus },
];

export const toolBySlug = (slug: string) => BLADE_TOOLS.find((t) => t.slug === slug);
export const plannedTools = () => BLADE_TOOLS.filter((t) => t.status === "soon");
