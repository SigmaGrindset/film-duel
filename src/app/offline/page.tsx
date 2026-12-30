import type { Metadata } from "next";
import { BackOnline } from "@/ui/BackOnline";

export const metadata: Metadata = { title: "Offline", robots: { index: false } };

/** What the service worker shows when a page can't be loaded. It holds no data, so it needs no login. */
export default function OfflinePage() {
  return (
    <main className="front">
      <div>
        <h1>You&apos;re offline</h1>
        <p>Film Duel needs a connection. Duel answers you already gave are kept on this phone and sent when you&apos;re back online.</p>
        {/* A plain link: a full load, so the app starts again and sends the waiting answers. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="primary" href="/">
          Try again
        </a>
        <BackOnline />
      </div>
    </main>
  );
}
