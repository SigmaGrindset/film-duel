import type { Metadata } from "next";
import { TryAgain } from "@/ui/TryAgain";

export const metadata: Metadata = { title: "Offline", robots: { index: false } };

/** What the service worker shows when a page can't be loaded. It holds no data, so it needs no login. */
export default function OfflinePage() {
  return (
    <main className="front">
      <div>
        <h1>You&apos;re offline</h1>
        <p>Film Duel needs a connection. Duel answers you already gave are kept on this device and sent when you&apos;re back online.</p>
        <TryAgain />
      </div>
    </main>
  );
}
