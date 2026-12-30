import { useEffect, useRef } from "react";

/**
 * Keys that do what a button on the screen does, by the key's name in lower case ("arrowleft", "1", "z"). They are off while
 * something is typed, while a key is held down, and with Ctrl, Alt or ⌘, except that Ctrl+Z and ⌘Z are the same as "z".
 */
export function useKeys(keys: Record<string, () => void>) {
  const now = useRef(keys);
  useEffect(() => {
    now.current = keys;
  });
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      const command = event.ctrlKey || event.metaKey;
      if (event.repeat || event.altKey || (command && key !== "z") || event.shiftKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select")) return;
      const run = now.current[key];
      if (!run) return;
      event.preventDefault();
      run();
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, []);
}
