import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { ConnectionStatus } from "@/components/system/ConnectionStatus";
import { SITE } from "@/lib/constants";

const inter = Inter({
  subsets: ["latin"],
  display: "swap",
  variable: "--font-inter",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: ["normal", "italic"],
  display: "swap",
  variable: "--font-instrument",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  display: "swap",
  variable: "--font-jetbrains",
});

export const metadata: Metadata = {
  title: {
    default: "THREADFORM — Collaborative AI Textile Studio",
    template: "%s — THREADFORM",
  },
  description:
    "THREADFORM is a collaborative AI textile studio. Draw together on one shared canvas, then let Gemini analyse the composition and Cloudflare FLUX create finished 2D textile artwork.",
  applicationName: SITE.name,
  keywords: [
    "collaborative drawing",
    "AI textile art",
    "abstract textile design",
    "projection mapping",
    "generative art",
  ],
  openGraph: {
    title: "THREADFORM — Collaborative AI Textile Studio",
    description: "Draw together on one shared canvas and turn it into finished 2D textile artwork.",
    siteName: SITE.name,
    type: "website",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: "#0b0b0c",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${inter.variable} ${instrumentSerif.variable} ${jetbrainsMono.variable}`}>
      <body className="min-h-screen bg-ink text-bone antialiased">
        <a href="#main" className="skip-link">
          Skip to content
        </a>
        <Navbar />
        <main id="main" tabIndex={-1} className="outline-none">
          <AppErrorBoundary>{children}</AppErrorBoundary>
        </main>
        <Footer />
        <ConnectionStatus />
      </body>
    </html>
  );
}
