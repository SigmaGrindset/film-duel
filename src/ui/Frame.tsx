import Link from "next/link";
import type { ReactNode } from "react";
import { Tabs, type TabId } from "./Tabs";

/** What every page has: a top row (`left`, `right` next to the gear, and the gear to Settings, marked on the Settings page), the page, and the tabs at the bottom. */
export function Frame({ current, settings, left, right, children }: { current?: TabId; settings?: boolean; left?: ReactNode; right?: ReactNode; children?: ReactNode }) {
  return (
    <div className="app">
      <header className="top">
        <div className="top-left">{left}</div>
        <div className="top-right">
          {right}
          <Link className="gear" href="/settings" aria-label="Settings" aria-current={settings ? "page" : undefined}>
            {/* A solid gear: eight teeth joined to the body, and a hole. Drawn to read as a gear at 24px. */}
            <svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" fillRule="evenodd" aria-hidden="true">
              <path d="M10.42 4.57L10.54 1.60L13.46 1.60L13.58 4.57A7.6 7.6 0 0 1 16.14 5.63L18.32 3.61L20.39 5.68L18.37 7.86A7.6 7.6 0 0 1 19.43 10.42L22.40 10.54L22.40 13.46L19.43 13.58A7.6 7.6 0 0 1 18.37 16.14L20.39 18.32L18.32 20.39L16.14 18.37A7.6 7.6 0 0 1 13.58 19.43L13.46 22.40L10.54 22.40L10.42 19.43A7.6 7.6 0 0 1 7.86 18.37L5.68 20.39L3.61 18.32L5.63 16.14A7.6 7.6 0 0 1 4.57 13.58L1.60 13.46L1.60 10.54L4.57 10.42A7.6 7.6 0 0 1 5.63 7.86L3.61 5.68L5.68 3.61L7.86 5.63A7.6 7.6 0 0 1 10.42 4.57ZM12 8.6a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8Z" />
            </svg>
          </Link>
        </div>
      </header>
      <main className="main">{children}</main>
      <Tabs current={current} />
    </div>
  );
}
