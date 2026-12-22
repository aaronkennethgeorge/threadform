"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { isBackendConfigured } from "@/lib/api";

const NAV_LINKS = [
  { href: "/explore", label: "Explore" },
  { href: "/studio", label: "Sketch Studio" },
  { href: "/technology", label: "Technology" },
  { href: "/about", label: "About" },
] as const;

function isActive(pathname: string, href: string): boolean {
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
            ? "border-line bg-ink/85 backdrop-blur-md"
            : "border-transparent bg-gradient-to-b from-ink/70 to-transparent"
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-6 px-5 md:h-20 md:px-10">
          <Link
            href="/"
            aria-label="THREADFORM — home"
            className="group inline-flex items-baseline gap-1.5 text-bone"
          >
            <span className="text-[15px] font-semibold uppercase tracking-[0.34em] transition-colors group-hover:text-citron md:text-base">
              Threadform
            </span>
            <span aria-hidden="true" className="font-mono text-[10px] text-bone-faint">
              ®
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden items-center gap-8 md:flex">
            {NAV_LINKS.map((link) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className={`font-mono text-[11px] uppercase tracking-[0.18em] transition-colors ${
                    active ? "text-bone" : "text-bone-dim hover:text-bone"
                  }`}
                >
                  <span className={active ? "border-b border-citron pb-1" : "pb-1"}>{link.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="hidden md:block">
            <ButtonLink href="/studio" variant="secondary" size="sm">
              Start sketching
            </ButtonLink>
          </div>

          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-expanded={menuOpen}
            aria-controls="mobile-menu"
            aria-label="Open menu"
            className="inline-flex h-11 w-11 items-center justify-center border border-bone/20 text-bone transition-colors hover:border-bone md:hidden"
          >
            <Menu size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      <Modal open={menuOpen} onClose={() => setMenuOpen(false)} title="Site menu" className="md:hidden">
        <div id="mobile-menu" className="flex h-full flex-col">
          <div className="flex items-center justify-between">
            <span className="eyebrow text-bone-dim">Menu</span>
            <button
              type="button"
              onClick={() => setMenuOpen(false)}
              aria-label="Close menu"
              className="inline-flex h-11 w-11 items-center justify-center border border-bone/20 text-bone transition-colors hover:border-bone"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>

          <nav aria-label="Mobile" className="mt-14 flex flex-col">
            {NAV_LINKS.map((link, index) => {
              const active = isActive(pathname, link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? "page" : undefined}
                  className="group flex items-baseline justify-between border-b border-line py-5"
                >
                  <span className="flex items-baseline gap-4">
                    <span className="font-mono text-[10px] text-bone-faint">0{index + 1}</span>
                    <span
                      className={`display text-4xl transition-colors ${
                        active ? "text-citron" : "text-bone group-hover:text-citron"
                      }`}
                    >
                      {link.label}
                    </span>
                  </span>
                  <ArrowUpRight size={18} aria-hidden="true" className="text-bone-faint transition-colors group-hover:text-citron" />
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto pt-12">
            <ButtonLink href="/studio" variant="primary" size="lg" className="w-full" iconAfter={<ArrowUpRight size={14} />}>
              Start sketching
            </ButtonLink>
            <p className="mt-6 text-sm leading-relaxed text-bone-dim">
              {isBackendConfigured
                ? "Research prototype. The backend may run in mock mode (no AI) or live AI mode; every result is labelled."
                : "Frontend-only prototype. No backend, AI generation or storage is connected on this site."}
            </p>
          </div>
        </div>
      </Modal>
    </>
  );
}
