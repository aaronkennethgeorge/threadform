"use client";

import Image from "next/image";
import { Heart } from "lucide-react";
import { CATEGORY_LABEL } from "@/lib/constants";
import type { Sketch } from "@/lib/types";

interface SketchCardProps {
  sketch: Sketch;
  liked: boolean;
  onToggleLike: (sketchId: string) => void;
}

/** One gallery item: sketch image, title, short description, contributor and a like button. */
export function SketchCard({ sketch, liked, onToggleLike }: SketchCardProps) {
  const likeCount = sketch.likes + (liked ? 1 : 0);

  return (
    <article className="group flex flex-col">
      <div className="relative aspect-[3/4] overflow-hidden border border-line bg-paper">
        <Image
          src={sketch.imageUrl}
          alt={`Hand-drawn fashion sketch: ${sketch.title}`}
          fill
          sizes="(min-width: 1024px) 30vw, (min-width: 640px) 45vw, 92vw"
          className="object-cover transition-transform duration-700 ease-out group-hover:scale-[1.03]"
        />
      </div>

      <div className="flex flex-1 flex-col pt-4">
        <div className="flex items-start justify-between gap-4">
          <h3 className="font-serif text-2xl leading-tight text-bone">{sketch.title}</h3>
          <button
            type="button"
            aria-pressed={liked}
            aria-label={liked ? `Remove your like from ${sketch.title}` : `Like ${sketch.title}`}
            onClick={() => onToggleLike(sketch.id)}
            className={`inline-flex shrink-0 items-center gap-2 border px-2.5 py-2 font-mono text-[11px] tabular-nums transition-colors ${
              liked
                ? "border-citron text-citron"
                : "border-bone/15 text-bone-dim hover:border-bone/45 hover:text-bone"
            }`}
          >
            <Heart size={14} aria-hidden="true" fill={liked ? "currentColor" : "none"} />
            {likeCount}
          </button>
        </div>

        <p className="mt-2 line-clamp-2 text-sm leading-relaxed text-bone-dim">{sketch.description}</p>

        <div className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-3">
          <p className="min-w-0 truncate text-xs text-bone-dim">
            <span className="text-bone-faint">by </span>
            {sketch.contributorName}
          </p>
          <p className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-bone-faint">
            {CATEGORY_LABEL[sketch.category]}
          </p>
        </div>
      </div>
    </article>
  );
}
