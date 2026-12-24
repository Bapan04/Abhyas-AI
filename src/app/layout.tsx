import type { Metadata, Viewport } from "next";
import { Source_Serif_4 } from "next/font/google";
import Link from "next/link";
import { LogoMark } from "@/components/Logo";
import "./globals.css";

const serif = Source_Serif_4({ subsets: ["latin"], weight: ["600"], variable: "--font-source-serif", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Abhyas AI · Voice mock interviews", template: "%s · Abhyas AI" },
  description:
    "Practise interviews out loud. A voice agent asks the questions, your spoken answers are transcribed, and you get a structured, explainable report.",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#1f4d3a",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={serif.variable}>
      <body className="min-h-dvh font-sans">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow"
        >
          Skip to content
        </a>
        <header className="no-print border-b border-ink-200 bg-surface">
          <nav
            aria-label="Main"
            className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4 sm:px-6"
          >
            <Link href="/" className="flex items-center gap-2 font-semibold text-ink-900">
              <LogoMark className="h-8 w-8" />
              <span>
                Abhyas <span className="text-saffron">AI</span>
              </span>
            </Link>
            <div className="flex items-center gap-1 text-sm">
              <Link href="/" className="rounded-md px-3 py-2 text-ink-600 hover:bg-ink-100 hover:text-ink-900">
                My interviews
              </Link>
              <Link
                href="/setup"
                className="rounded-md bg-brand-600 px-3 py-2 font-medium text-white hover:bg-brand-700"
              >
                New interview
              </Link>
            </div>
          </nav>
        </header>
        <main id="main" className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-10">
          {children}
        </main>
      </body>
    </html>
  );
}
