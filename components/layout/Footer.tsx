import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { SITE } from "@/lib/constants";

const COLUMNS = [
  {
    title: "Create",
    links: [
      { href: "/studio", label: "Solo studio" },
      { href: "/studio/collab", label: "Shared canvas" },
    ],
  },
  {
    title: "Discover",
    links: [
      { href: "/gallery", label: "Completed artwork" },
      { href: "/admin", label: "Admin dashboard" },
    ],
  },
] as const;

export function Footer() {
  return (
    <footer className="relative overflow-hidden border-t border-white/10 bg-[#09090c]">
      <div className="mx-auto max-w-[1800px] px-5 pt-14 md:px-8 md:pt-20">
        <div className="grid gap-10 md:grid-cols-12 md:gap-8">
          <div className="md:col-span-6">
            <p className="text-[15px] font-semibold uppercase tracking-[0.34em] text-bone">Threadform</p>
            <p className="display mt-4 max-w-md text-3xl text-bone md:text-4xl">Draw together. Leave a textile legacy.</p>
            <p className="mt-5 max-w-md text-sm leading-relaxed text-bone-dim">
              A collaborative AI textile studio. Every artist draws on one shared canvas, Gemini reads the complete
              composition, and Cloudflare FLUX turns it into finished 2D textile artwork.
            </p>
          </div>

          {COLUMNS.map((column) => (
            <nav key={column.title} aria-label={column.title} className="md:col-span-3">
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
        </div>

        <div className="mt-14 flex flex-col gap-3 border-t border-white/10 py-6 text-xs text-bone-faint sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} THREADFORM. {SITE.tagline}</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.16em]">Collaborative AI textile studio</p>
        </div>
      </div>

      <p
        aria-hidden="true"
        className="pointer-events-none -mb-[2.2vw] select-none whitespace-nowrap text-center font-sans text-[17.6vw] font-semibold uppercase leading-[0.78] tracking-[0.06em] text-bone/[0.04]"
      >
        Threadform
      </p>
    </footer>
  );
}
