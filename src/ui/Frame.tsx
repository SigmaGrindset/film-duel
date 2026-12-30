import Link from "next/link";
import type { ReactNode } from "react";
import { Tabs, type TabId } from "./Tabs";
import { ThemeButton } from "./Theme";

type Props = {
  current?: TabId;
  settings?: boolean;
  left?: ReactNode;
  /** What just happened, with Undo (a `NoteBar`). It has its own place in the top row, so the page never moves for it. */
  note?: ReactNode;
  right?: ReactNode;
  children?: ReactNode;
};

/**
 * What every page has: a top row (`left`, `note`, `right`), the page, the tabs, the light and dark switch, and the way to
 * Settings, marked on the Settings page. On a phone the tabs are at the bottom and the last two in the top row. On a
 * computer all of them are in a column at the side.
 */
export function Frame({ current, settings, left, note, right, children }: Props) {
  return (
    <div className="app">
      <p className="brand" aria-hidden="true">Film Duel</p>
      <header className="top">
        <div className="top-left">{left}</div>
        {note}
        <div className="top-right">{right}</div>
        <div className="tools">
          <ThemeButton />
          <Link className="tool gear" href="/settings" aria-label="Settings" aria-current={settings ? "page" : undefined}>
            {/* A solid gear: eight teeth joined to the body, and a hole. Drawn to read as a gear at 24px. */}
            <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" fillRule="evenodd" aria-hidden="true">
              <path d="M10.42 4.57L10.54 1.60L13.46 1.60L13.58 4.57A7.6 7.6 0 0 1 16.14 5.63L18.32 3.61L20.39 5.68L18.37 7.86A7.6 7.6 0 0 1 19.43 10.42L22.40 10.54L22.40 13.46L19.43 13.58A7.6 7.6 0 0 1 18.37 16.14L20.39 18.32L18.32 20.39L16.14 18.37A7.6 7.6 0 0 1 13.58 19.43L13.46 22.40L10.54 22.40L10.42 19.43A7.6 7.6 0 0 1 7.86 18.37L5.68 20.39L3.61 18.32L5.63 16.14A7.6 7.6 0 0 1 4.57 13.58L1.60 13.46L1.60 10.54L4.57 10.42A7.6 7.6 0 0 1 5.63 7.86L3.61 5.68L5.68 3.61L7.86 5.63A7.6 7.6 0 0 1 10.42 4.57ZM12 8.6a3.4 3.4 0 1 0 0 6.8a3.4 3.4 0 1 0 0-6.8Z" />
            </svg>
            <span className="tool-name">Settings</span>
          </Link>
        </div>
      </header>
      <main className="main">{children}</main>
      <Tabs current={current} />
    </div>
  );
}
