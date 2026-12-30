"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getTheme, isLight, setTheme, subscribe, watchTheme, type Theme } from "@/client/theme";

/** Renders nothing. Keeps the page in the chosen theme while the app is open. */
export function ThemeKeeper() {
  useEffect(() => watchTheme(), []);
  return null;
}

/**
 * Switches between dark and light, from any page. Both faces are in the page and the CSS shows the right one, so it is right
 * from the first paint, before any script of the app has run.
 */
export function ThemeButton() {
  const line = { viewBox: "0 0 24 24", width: 24, height: 24, fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
  return (
    <button className="tool theme" onClick={() => setTheme(isLight() ? "dark" : "light")}>
      <span className="when-dark">
        <svg {...line}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4" />
        </svg>
        <span className="tool-name">Light mode</span>
      </span>
      <span className="when-light">
        <svg {...line}>
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
        </svg>
        <span className="tool-name">Dark mode</span>
      </span>
    </button>
  );
}

const choices: { theme: Theme; name: string }[] = [
  { theme: "dark", name: "Dark" },
  { theme: "light", name: "Light" },
  { theme: "system", name: "Same as device" },
];

/** The same choice in Settings, with a third one: the same as the phone or computer. */
export function ThemeChoice() {
  const theme = useSyncExternalStore(subscribe, getTheme, () => "dark" as const);
  return (
    <section className="part">
      <h2 className="small-head">Appearance</h2>
      <div className="switch choices" role="group" aria-label="Appearance">
        {choices.map((choice) => (
          <button key={choice.theme} aria-pressed={theme === choice.theme} onClick={() => setTheme(choice.theme)}>
            {choice.name}
          </button>
        ))}
      </div>
    </section>
  );
}
