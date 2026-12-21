"use client";

import Image from "next/image";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { ButtonLink } from "@/components/ui/Button";
import { Loader, Notice, Skeleton } from "@/components/ui/Loader";
import { useContributors, useSketches } from "@/hooks/useSketches";
import { CATEGORY_LABEL } from "@/lib/constants";

/**
 * Community band. Loads contributors and recent sketches through the data
 * service hooks so the loading and error states are real, not decorative.
 */
export function CommunityContributions() {
  const sketches = useSketches({ limit: 4 });
  const contributors = useContributors();

  const loading = sketches.loading || contributors.loading;
  const error = sketches.error ?? contributors.error;

  return (
    <section aria-labelledby="community-heading" className="border-t border-line bg-ink-soft">
      <div className="mx-auto max-w-[1600px] px-5 py-24 md:px-10 md:py-36">
        <div className="grid gap-8 md:grid-cols-12 md:items-end">
          <div className="md:col-span-8">
            <p className="eyebrow text-bone-dim">05 — Community</p>
            <h2 id="community-heading" className="display mt-5 max-w-3xl text-[clamp(2rem,4.2vw,3.9rem)] text-bone">
              Twelve sketches. Six hands. <span className="italic text-bone-dim">One shared studio.</span>
            </h2>
          </div>
          <div className="md:col-span-4 md:justify-self-end">
            <ButtonLink href="/explore" variant="secondary" size="md" iconAfter={<ArrowUpRight size={14} />}>
              Explore the gallery
            </ButtonLink>
          </div>
        </div>

        {error ? (
          <Notice tone="error" className="mt-12">
            {error}{" "}
            <button type="button" onClick={() => { sketches.reload(); contributors.reload(); }} className="underline underline-offset-4">
              Try again
            </button>
          </Notice>
        ) : (
          <div className="mt-16 grid gap-12 lg:grid-cols-12 lg:gap-10">
            {/* Recent sketches */}
            <div className="lg:col-span-7">
              <p className="eyebrow mb-6 text-bone-faint">Recently added</p>
              {loading || !sketches.data ? (
                <div className="flex items-center gap-4 text-bone-dim">
                  <Loader label="Loading recent sketches" size="sm" />
                </div>
              ) : (
                <ul className="grid grid-cols-2 gap-x-5 gap-y-8 sm:grid-cols-4">
                  {sketches.data.map((sketch) => (
                    <li key={sketch.id}>
                      <Link href="/explore" className="group block">
                        <div className="relative aspect-[3/4] overflow-hidden border border-line bg-paper">
                          <Image
                            src={sketch.imageUrl}
                            alt={`Hand-drawn sketch: ${sketch.title}`}
                            fill
                            sizes="(min-width: 1024px) 14vw, 45vw"
                            className="object-cover transition-transform duration-700 group-hover:scale-[1.04]"
                          />
                        </div>
                        <p className="mt-3 truncate text-sm text-bone transition-colors group-hover:text-citron">
                          {sketch.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-bone-dim">{sketch.contributorName}</p>
                        <p className="mt-1 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                          {CATEGORY_LABEL[sketch.category]}
                        </p>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            {/* Contributors */}
            <div className="lg:col-span-5">
              <p className="eyebrow mb-6 text-bone-faint">Contributors</p>
              {loading || !contributors.data ? (
                <ul className="space-y-4" aria-hidden="true">
                  {[0, 1, 2, 3].map((row) => (
                    <li key={row} className="flex items-center justify-between gap-4 border-b border-line pb-4">
                      <Skeleton className="h-4 w-40" />
                      <Skeleton className="h-3 w-16" />
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="border-t border-line">
                  {contributors.data.map((contributor) => (
                    <li
                      key={contributor.id}
                      className="flex items-baseline justify-between gap-6 border-b border-line py-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm text-bone">{contributor.name}</p>
                        <p className="mt-1 truncate text-xs text-bone-dim">
                          {contributor.discipline}
                          {contributor.location ? ` · ${contributor.location}` : ""}
                        </p>
                      </div>
                      <p className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
                        {contributor.sketchCount} {contributor.sketchCount === 1 ? "sketch" : "sketches"}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
