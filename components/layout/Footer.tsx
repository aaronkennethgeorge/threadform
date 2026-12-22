import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { isBackendConfigured } from "@/lib/api";
import { SITE } from "@/lib/constants";

const COLUMNS = [
  {
    title: "Explore",
    links: [
      { href: "/explore", label: "Sketch gallery" },
      { href: "/studio", label: "Fashion sketch studio" },
      { href: "/submit", label: "Submit a sketch" },
    ],
  },
  {
    title: "Project",
    links: [
      { href: "/about", label: "About THREADFORM" },
      { href: "/technology", label: "Technology pipeline" },
    ],
  },
] as const;

export function Footer() {
  const backendConnected = isBackendConfigured;

  return (
    <footer className="relative overflow-hidden border-t border-line bg-ink">
      <div className="mx-auto max-w-[1600px] px-5 pt-16 md:px-10 md:pt-24">
        <div className="grid gap-12 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-5">
            <p className="text-[15px] font-semibold uppercase tracking-[0.34em] text-bone">Threadform</p>
            <p className="display mt-5 max-w-sm text-3xl text-bone md:text-4xl">{SITE.tagline}</p>
            <p className="mt-6 max-w-sm text-sm leading-relaxed text-bone-dim">
              An experimental platform for collaborative AI fashion. Human sketches go in. Shared garment concepts
              and Blender previews come out.
            </p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title} className="md:col-span-2">
              <h2 className="eyebrow text-bone-faint">{column.title}</h2>
              <ul className="mt-5 space-y-3">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="group inline-flex items-center gap-1.5 text-sm text-bone-dim transition-colors hover:text-bone"
                    >
                      {link.label}
                      <ArrowUpRight
                        size={13}
                        aria-hidden="true"
                        className="opacity-0 transition-opacity group-hover:opacity-100"
                      />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div className="md:col-span-3">
            <h2 className="eyebrow text-bone-faint">Prototype status</h2>
            <ul className="mt-5 space-y-3 font-mono text-[11px] uppercase tracking-[0.12em] text-bone-dim">
              <li className="flex items-center gap-3">
                <span aria-hidden="true" className="h-1.5 w-1.5 bg-citron" />
                Frontend interface
              </li>
              <li className="flex items-center gap-3">
                <span aria-hidden="true" className={`h-1.5 w-1.5 ${backendConnected ? "bg-citron" : "bg-bone/25"}`} />
                {backendConnected ? "AI pipeline — live or labelled mock" : "AI pipeline — not connected"}
              </li>
              <li className="flex items-center gap-3">
                <span aria-hidden="true" className={`h-1.5 w-1.5 ${backendConnected ? "bg-citron" : "bg-bone/25"}`} />
                {backendConnected ? "Storage & database — connected" : "Accounts and storage — not connected"}
              </li>
              <li className="flex items-center gap-3">
                <span aria-hidden="true" className={`h-1.5 w-1.5 ${backendConnected ? "bg-citron" : "bg-bone/25"}`} />
                Blender — template previews + GLB for projection mapping
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-16 flex flex-col gap-3 border-t border-line py-7 text-xs text-bone-faint sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} THREADFORM. Experimental research prototype.</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em]">
            {backendConnected ? "FastAPI backend connected · research prototype" : "Ready for FastAPI + Supabase integration"}
          </p>
        </div>
      </div>

      <p
        aria-hidden="true"
        className="pointer-events-none -mb-[2.2vw] select-none whitespace-nowrap text-center font-sans text-[17.6vw] font-semibold uppercase leading-[0.78] tracking-[0.06em] text-bone/[0.045]"
      >
        Threadform
      </p>
    </footer>
  );
}
