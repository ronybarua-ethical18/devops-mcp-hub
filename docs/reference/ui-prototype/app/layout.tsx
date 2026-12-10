// Root layout for every prototype page: loads the three fonts and applies the saved theme before first paint.
// Dark is served by default; the inline script adds the "light" class only when the browser saved it.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { IBM_Plex_Mono, IBM_Plex_Sans, Inter_Tight } from "next/font/google";
import { themeInitScript } from "@/lib/theme";
import "./globals.css";

const sans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
});

const mono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-plex-mono",
});

const display = Inter_Tight({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  variable: "--font-inter-tight",
});

export const metadata: Metadata = {
  title: "DevOps MCP Hub",
  description:
    "Let AI investigate production without handing it your keys. One secure MCP endpoint for GitHub, Vercel, Sentry and Postgres.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="en"
      className={`${sans.variable} ${mono.variable} ${display.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="text-[15px] leading-normal">{children}</body>
    </html>
  );
}
