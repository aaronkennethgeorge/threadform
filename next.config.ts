import type { NextConfig } from "next";

/**
 * Image hosts: local assets live in /public/images. When the FastAPI backend is
 * connected (NEXT_PUBLIC_API_BASE_URL), uploaded sketches and generated garment
 * previews are served from its /media path, so that origin must be allowed.
 */
function isPrivateHost(hostname: string): boolean {
  if (hostname === "localhost" || hostname === "::1" || hostname.endsWith(".local")) return true;
  const match = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(hostname);
  if (!match) return false;
  const a = Number(match[1]);
  const b = Number(match[2]);
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

function backendImageSettings() {
  const patterns: NonNullable<NextConfig["images"]>["remotePatterns"] = [
    { protocol: "http", hostname: "localhost", port: "8000", pathname: "/media/**" },
    { protocol: "http", hostname: "127.0.0.1", port: "8000", pathname: "/media/**" },
  ];
  let allowLocal = false;
  const base = process.env.NEXT_PUBLIC_API_BASE_URL;
  if (base) {
    try {
      const url = new URL(base);
      allowLocal = isPrivateHost(url.hostname);
      const exists = patterns.some(
        (p) => p && p.hostname === url.hostname && p.port === url.port && p.protocol === url.protocol.replace(":", ""),
      );
      if (!exists) {
        patterns.push({
          protocol: url.protocol.replace(":", "") as "http" | "https",
          hostname: url.hostname,
          port: url.port,
          pathname: "/media/**",
        });
      }
    } catch {
      // Invalid URL: API calls fail with a clear network error at runtime.
    }
  }
  return { patterns, allowLocal };
}

const { patterns: imagePatterns, allowLocal: backendOnLocalNetwork } = backendImageSettings();

const nextConfig: NextConfig = {
  output: "standalone",
  reactStrictMode: true,
  images: {
    // Sketches and garment stills are local, pre-sized assets in /public/images.
    formats: ["image/webp"],
    remotePatterns: imagePatterns,
    // The prototype backend normally runs on localhost / a private LAN address.
    // Next refuses to optimise images from private IPs unless this is set.
    // It is only enabled when NEXT_PUBLIC_API_BASE_URL points at such a host.
    dangerouslyAllowLocalIP: backendOnLocalNetwork,
  },
  async redirects() {
    return [
      { source: "/explore", destination: "/gallery", permanent: false },
      { source: "/submit", destination: "/studio", permanent: false },
      { source: "/about", destination: "/studio/collab", permanent: false },
      { source: "/technology", destination: "/studio/collab", permanent: false },
    ];
  },
  async headers() {
    const apiOrigin = (() => {
      try {
        return process.env.NEXT_PUBLIC_API_BASE_URL
          ? new URL(process.env.NEXT_PUBLIC_API_BASE_URL).origin
          : "";
      } catch {
        return "";
      }
    })();
    const csp = [
      "default-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "script-src 'self' 'unsafe-inline' https://static.cloudflareinsights.com",
      "style-src 'self' 'unsafe-inline'",
      "font-src 'self' data:",
      "img-src 'self' data: blob: https:",
      `connect-src 'self' https://cloudflareinsights.com${apiOrigin ? ` ${apiOrigin}` : ""}`,
      `frame-src 'self'${apiOrigin ? ` ${apiOrigin}` : ""}`,
      "media-src 'self' blob:",
      "worker-src 'self' blob:",
    ].join("; ");
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
          { key: "Content-Security-Policy", value: csp },
        ],
      },
      {
        source: "/models/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" }],
      },
    ];
  },
};

export default nextConfig;
