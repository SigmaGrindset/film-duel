import Link from "next/link";
import type { ReactNode } from "react";

const icon = (shapes: ReactNode) => (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shapes}
  </svg>
);

const tabs = [
  // Two posters side by side.
  { id: "duel", name: "Duel", href: "/", icon: icon(<><rect x="2.5" y="5" width="8" height="14" rx="1.5" /><rect x="13.5" y="5" width="8" height="14" rx="1.5" /></>) },
  // A compass: what to watch next.
  { id: "for-you", name: "For you", href: "/for-you", icon: icon(<><circle cx="12" cy="12" r="9" /><path d="m15.5 8.5-2 5-5 2 2-5z" /></>) },
  { id: "watchlist", name: "Watchlist", href: "/watchlist", icon: icon(<path d="M6.5 3.5h11v17L12 16.2 6.5 20.5z" />) },
  // A podium: the ranking.
  { id: "my-films", name: "My films", href: "/my-films", icon: icon(<path d="M3 20v-7h6v7M9 20V5h6v15M15 20v-10h6v10M2 20h20" />) },
] as const;

export type TabId = (typeof tabs)[number]["id"];

/** The tab an address belongs to ("/watchlist/add" is the Watchlist's). Settings and anything else: none. */
export const tabFor = (pathname: string) =>
  tabs.find((tab) => (tab.href === "/" ? pathname === "/" : pathname === tab.href || pathname.startsWith(`${tab.href}/`)))?.id;

/** The four tabs with the current one marked: at the bottom of a phone, down the side of a computer. */
export function Tabs({ current }: { current?: TabId }) {
  return (
    <nav className="tabs" aria-label="Tabs">
      {tabs.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === current ? "page" : undefined}>
          {tab.icon}
          {tab.name}
        </Link>
      ))}
    </nav>
  );
}
