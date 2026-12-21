"use client";

import { useId } from "react";
import { SKETCH_CATEGORIES } from "@/lib/constants";
import type { SketchCategory } from "@/lib/types";

interface CategorySelectorProps {
  value: SketchCategory | "";
  onChange: (value: SketchCategory) => void;
  error?: string | null;
}

/** Radio group of sketch categories, styled as selectable chips. */
export function CategorySelector({ value, onChange, error }: CategorySelectorProps) {
  const errorId = useId();

  return (
    <fieldset aria-describedby={error ? errorId : undefined}>
      <legend className="field-label">Sketch category</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {SKETCH_CATEGORIES.map((category) => {
          const checked = value === category.id;
          return (
            <label
              key={category.id}
              className={`flex cursor-pointer items-center gap-3 border px-3 py-3 transition-colors ${
                checked
                  ? "border-citron bg-citron/[0.07] text-bone"
                  : "border-bone/15 text-bone-dim hover:border-bone/40 hover:text-bone"
              }`}
            >
              <input
                type="radio"
                name="sketch-category"
                value={category.id}
                checked={checked}
                onChange={() => onChange(category.id)}
                className="peer sr-only"
              />
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full border ${
                  checked ? "border-citron bg-citron" : "border-bone/40"
                }`}
              />
              <span className="font-mono text-[11px] uppercase tracking-[0.14em] peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-4 peer-focus-visible:outline-citron">
                {category.label}
              </span>
            </label>
          );
        })}
      </div>
      {error ? (
        <p id={errorId} role="alert" className="mt-3 text-sm text-[#f0b7a6]">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
