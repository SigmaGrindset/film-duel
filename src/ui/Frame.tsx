import Link from "next/link";
import type { ReactNode } from "react";
import { Tabs, type TabId } from "./Tabs";

/** What every page has: a top row (`left` and the gear to Settings), the page, and the tabs at the bottom. */
export function Frame({ current, left, children }: { current?: TabId; left?: ReactNode; children?: ReactNode }) {
  return (
    <div className="app">
      <header className="top">
        <div className="top-left">{left}</div>
        <Link className="gear" href="/settings" aria-label="Settings">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="12" cy="12" r="3.2" />
            <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1" />
          </svg>
        </Link>
      </header>
      <main className="main">{children}</main>
      <Tabs current={current} />
    </div>
  );
}
