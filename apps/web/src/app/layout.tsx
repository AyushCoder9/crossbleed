import type { Metadata, Viewport } from "next";
import { Anybody, B612, B612_Mono } from "next/font/google";
import "./globals.css";

const anybody = Anybody({ subsets: ["latin"], axes: ["wdth"], variable: "--font-anybody", display: "swap" });
const b612 = B612({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-b612", display: "swap" });
const mono = B612_Mono({ subsets: ["latin"], weight: ["400", "700"], variable: "--font-mono", display: "swap" });

export const metadata: Metadata = {
  metadataBase: new URL("https://crossbleed.vercel.app"),
  title: { default: "Crossbleed: find leaks between customers", template: "%s · Crossbleed" },
  description:
    "Crossbleed tests every code change for leaks between customers. It names whose data got out, which field, and where.",
  openGraph: { type: "website", siteName: "Crossbleed" },
  twitter: { card: "summary_large_image" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#e4eaea" };

// Runs before paint, so a saved theme never flashes.
const theme = `try{if(localStorage.getItem("lamp")==="on")document.documentElement.dataset.theme="uv"}catch{}`;

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${anybody.variable} ${b612.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: a constant string, allowed by its hash */}
        <script dangerouslySetInnerHTML={{ __html: theme }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
