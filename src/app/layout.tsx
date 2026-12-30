import type { Metadata, Viewport } from "next";
import { Sofia_Sans, Sofia_Sans_Extra_Condensed } from "next/font/google";
import { ServiceWorker } from "@/ui/ServiceWorker";
import "./globals.css";

const title = Sofia_Sans_Extra_Condensed({ subsets: ["latin", "latin-ext"], variable: "--font-title" });
const text = Sofia_Sans({ subsets: ["latin", "latin-ext"], variable: "--font-text" });

export const metadata: Metadata = {
  title: "Film Duel",
  description: "Sort the films you have seen, duel them and find what to watch next.",
  icons: { icon: { url: "/icons/icon.svg", type: "image/svg+xml" }, apple: "/icons/icon-192.png" },
};

export const viewport: Viewport = { themeColor: "#0a0a0d", viewportFit: "cover" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${title.variable} ${text.variable}`}>
      <body>
        {children}
        <ServiceWorker />
      </body>
    </html>
  );
}
