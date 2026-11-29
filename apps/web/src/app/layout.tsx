import { ClerkProvider } from "@clerk/nextjs";
import { APP_NAME, APP_TAGLINE } from "@storyforge/shared";
import type { Metadata } from "next";
import localFont from "next/font/local";
import type { ReactNode } from "react";
import { THEME_BOOT_SCRIPT } from "../lib/theme";
import "./globals.css";

// Self-hosted variable fonts (see fonts/README.md): no network call at build or in the browser.
const display = localFont({
  src: "./fonts/BricolageGrotesque-latin.woff2",
  weight: "500 700",
  variable: "--font-bricolage",
  display: "swap",
});
const sans = localFont({
  src: "./fonts/InstrumentSans-latin.woff2",
  weight: "400 600",
  variable: "--font-instrument",
  display: "swap",
});

/**
 * Absolute base for the social image: NEXT_PUBLIC_SITE_URL when set, else Vercel's production
 * domain (set by Vercel at build time). Localhost only for local builds, never in production.
 */
const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: APP_NAME,
  description: `${APP_TAGLINE} Turn an approved shot planner into on-model storyboards and keyframes.`,
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "48x48" },
      { url: "/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon-32x32.png", sizes: "32x32", type: "image/png" },
      { url: "/favicon-16x16.png", sizes: "16x16", type: "image/png" },
    ],
    apple: "/apple-touch-icon.png",
    other: [{ rel: "mask-icon", url: "/safari-pinned-tab.svg", color: "#0D1220" }],
  },
  manifest: "/site.webmanifest",
  openGraph: {
    images: [{ url: "/og-image.png", width: 1200, height: 630 }],
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <ClerkProvider
      appearance={{
        variables: {
          colorPrimary: "#2F4A8A",
          borderRadius: "10px",
          fontFamily: "var(--font-instrument), system-ui, sans-serif",
        },
      }}
    >
      <html lang="en" className={`${display.variable} ${sans.variable}`} suppressHydrationWarning>
        <head>
          <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        </head>
        <body>{children}</body>
      </html>
    </ClerkProvider>
  );
}
