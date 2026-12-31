"use client";

import { useEffect } from "react";
import { logSafe } from "@/lib/resilience";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    logSafe("app.fatal_error", { message: error.message, digest: error.digest });
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#0b0b0c", color: "#f5f1e8", fontFamily: "system-ui, sans-serif" }}>
        <main
          role="alert"
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "24px",
          }}
        >
          <div
            style={{
              maxWidth: "560px",
              border: "1px solid rgba(255,255,255,0.14)",
              borderRadius: "24px",
              background: "#0f0f15",
              padding: "32px",
            }}
          >
            <p style={{ margin: 0, fontSize: "11px", letterSpacing: "0.18em", textTransform: "uppercase", color: "#f0b7a6" }}>
              THREADFORM could not start
            </p>
            <h1 style={{ margin: "14px 0 0", fontSize: "32px", fontWeight: 500 }}>The application hit an error.</h1>
            <p style={{ margin: "14px 0 0", lineHeight: 1.6, color: "#b9b4aa" }}>
              Reload the page to try again. Any draft saved on this device stays in this browser.
            </p>
            <div style={{ marginTop: "24px", display: "flex", gap: "12px", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={reset}
                style={{
                  border: 0,
                  borderRadius: "14px",
                  background: "#f5f1e8",
                  color: "#0b0b0c",
                  padding: "12px 20px",
                  cursor: "pointer",
                  fontWeight: 600,
                }}
              >
                Try again
              </button>
              <a
                href="/studio/collab"
                style={{
                  borderRadius: "14px",
                  border: "1px solid rgba(255,255,255,0.2)",
                  color: "#f5f1e8",
                  padding: "12px 20px",
                  textDecoration: "none",
                }}
              >
                Open studio
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
