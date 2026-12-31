"use client";

import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { ImageOff } from "lucide-react";

interface SafeImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
  alt: string;
  /** Small note shown in the fallback when the image cannot be loaded. */
  fallbackLabel?: string;
}

/**
 * Image element that never shows a broken icon or crashes a page when artwork
 * storage is temporarily unavailable. It shows a quiet framed placeholder.
 */
export function SafeImage({ src, alt, className = "", fallbackLabel, onError, ...rest }: SafeImageProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!src || failed) {
    return (
      <div
        role="img"
        aria-label={`${alt} — image unavailable`}
        className={`flex flex-col items-center justify-center gap-2 bg-[#15151c] p-4 text-center text-bone-faint ${className}`}
      >
        <ImageOff size={20} aria-hidden="true" />
        <span className="font-mono text-[9px] uppercase tracking-[0.12em]">
          {fallbackLabel ?? "Image unavailable"}
        </span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={className}
      onError={(event) => {
        setFailed(true);
        onError?.(event);
      }}
      {...rest}
    />
  );
}
