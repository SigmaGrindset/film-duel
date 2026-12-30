import Link from "next/link";

const tabs = [
  { id: "duel", name: "Duel", href: "/" },
  { id: "for-you", name: "For you", href: "/for-you" },
  { id: "watchlist", name: "Watchlist", href: "/watchlist" },
  { id: "my-films", name: "My films", href: "/my-films" },
] as const;

export type TabId = (typeof tabs)[number]["id"];

/** The tab an address belongs to ("/watchlist/add" is the Watchlist's). Settings and anything else: none. */
export const tabFor = (pathname: string) =>
  tabs.find((tab) => (tab.href === "/" ? pathname === "/" : pathname === tab.href || pathname.startsWith(`${tab.href}/`)))?.id;

/** The four tabs at the bottom, with the current one marked. */
export function Tabs({ current }: { current?: TabId }) {
  return (
    <nav className="tabs" aria-label="Tabs">
      {tabs.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === current ? "page" : undefined}>
          {tab.name}
        </Link>
      ))}
    </nav>
  );
}
