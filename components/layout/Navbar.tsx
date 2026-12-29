"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";

const NAV_LINKS = [
  { href: "/studio", label: "Studio" },
  { href: "/studio/collab", label: "Collaborate" },
  { href: "/gallery", label: "Gallery" },
  { href: "/admin", label: "Admin" },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/studio/collab") {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/studio/collab");
  }
  if (href === "/studio") return pathname === "/studio";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function Navbar() {
  const pathname = usePathname();
  const [scrolled, setScrolled] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  return (
    <>
      <header
        className={`fixed inset-x-0 top-0 z-50 border-b transition-colors duration-300 ${
          scrolled || menuOpen
            ? "border-white/10 bg-[#09090c]/90 backdrop-blur-xl"
            : "border-transparent bg-gradient-to-b from-[#09090c]/85 to-transparent"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1800px] items-center justify-between gap-6 px-5 md:h-[72px] md:px-8">
          <Link
            href="/studio/collab"
            aria-label="THREADFORM — collaborative studio"
            className="group inline-flex items-baseline gap-1.5 text-bone"
          >
            <span className="text-[15px] font-semibold uppercase tracking-[0.34em] transition-colors group-hover:text-citron md:text-base">
              Threadform
            </span>
            <span aria-hidden="true" className="font-mono text-[10px] text-bone-faint">
              ®
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] p-1 lg:flex">
            {NAV_LINKS.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-full px-4 py-2 font-mono text-[10px] uppercase tracking-[0.16em] transition-all ${
                    active ? "bg-bone text-ink" : "text-bone-dim hover:bg-white/[0.05] hover:text-bone"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>

          <div className="hidden lg:block">
            <ButtonLink href="/studio/collab" variant="secondary" size="sm" iconAfter={<ArrowUpRight size={13} />}>
              Open canvas
            </ButtonLink>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label="Open menu"
            className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-bone transition-colors hover:border-bone lg:hidden"
          >
            <Menu size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title="Site menu" className="lg:hidden">
        <div id="mobile-menu" className="flex h-full flex-col">
          <div className="flex items-center justify-between">
            <span className="eyebrow text-bone-dim">Menu</span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-bone transition-colors hover:border-bone"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <nav aria-label="Mobile" className="mt-10 flex flex-col">
            {NAV_LINKS.map((link, index) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className="group flex items-baseline justify-between border-b border-white/10 py-5"
                >
                  <span className="flex items-baseline gap-4">
                    <span className="font-mono text-[10px] text-bone-faint">0{index + 1}</span>
                    <span className={`display text-4xl transition-colors ${active ? "text-citron" : "text-bone group-hover:text-citron"}`}>
                      {link.label}
                    </span>
                  </span>
                  <ArrowUpRight size={18} aria-hidden="true" className="text-bone-faint transition-colors group-hover:text-citron" />
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto pt-10">
            <ButtonLink href="/studio/collab" variant="primary" size="lg" className="w-full" iconAfter={<ArrowUpRight size={14} />}>
              Open shared canvas
            </ButtonLink>
          </div>
        </div>
      </Modal>
    </>
  );
}
