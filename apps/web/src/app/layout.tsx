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

export const metadata: Metadata = {
  title: APP_NAME,
  description: `${APP_TAGLINE} Turn an approved shot planner into on-model storyboards and keyframes.`,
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
