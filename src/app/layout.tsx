import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Extra_Condensed } from "next/font/google";
import { darkBar, themeScript } from "@/client/theme";
import { ServiceWorker } from "@/ui/ServiceWorker";
import { ThemeKeeper } from "@/ui/Theme";
import "./globals.css";

const title = Sofia_Sans_Extra_Condensed({ subsets: ["latin", "latin-ext"], variable: "--font-title" });
const text = Sofia_Sans({ subsets: ["latin", "latin-ext"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "Film Duel",
  description: "Sort the films you have seen, duel them and find what to watch next.",
  icons: { icon: { url: "/icons/icon.svg", type: "image/svg+xml" }, apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // The script may set `data-theme` before React starts, and React leaves it.
    <html lang="en" className={`${title.variable} ${text.variable}`} suppressHydrationWarning>
      <head>
        {/* Not in `viewport` above: Next writes that again for every page, and the chosen theme's colour would be lost. */}
        <meta name="theme-color" content={darkBar} />
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        {children}
        <ThemeKeeper />
        <ServiceWorker />
      </body>
    </html>
  );
}
