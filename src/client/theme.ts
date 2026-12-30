/** What the owner chose, kept on this device: the app starts dark. "system" follows the phone or computer. */
export type Theme = "dark" | "light" | "system";

const KEY = "film-duel-theme";
/** The colour of the browser's own bars, the same as `--bg` in globals.css. */
const BAR = { dark: "#0b0b0f", light: "#f3f2f6" };
export const darkBar = BAR.dark;

/** Runs before the first paint, as a script in the page's head, so a light page never flashes dark. It says the same as `apply`. */
export const themeScript = `try{var t=localStorage.getItem("${KEY}");if(t==="light"||(t==="system"&&matchMedia("(prefers-color-scheme: light)").matches))document.documentElement.dataset.theme="light"}catch(e){}`;

const listeners = new Set<() => void>();
/** For a browser that keeps nothing: the choice then holds until the page is loaded again. */
let unsaved: Theme | null = null;

export function getTheme(): Theme {
  if (unsaved) return unsaved;
  try {
    const kept = localStorage.getItem(KEY);
    return kept === "light" || kept === "system" ? kept : "dark";
  } catch {
    return "dark";
  }
}

const systemIsLight = () => window.matchMedia("(prefers-color-scheme: light)");
/** Whether the page is light now. */
export const isLight = () => getTheme() === "light" || (getTheme() === "system" && systemIsLight().matches);

/** Shows the chosen theme: `data-theme` on the page picks the colours in globals.css. */
function apply() {
  const light = isLight();
  if (light) document.documentElement.dataset.theme = "light";
  else delete document.documentElement.dataset.theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", light ? BAR.light : BAR.dark);
  listeners.forEach((listener) => listener());
}

export function setTheme(theme: Theme) {
  unsaved = null;
  try {
    localStorage.setItem(KEY, theme);
  } catch {
    unsaved = theme;
  }
  apply();
}

/** Keeps up with the phone or computer, and with a change in another tab. Gives the way to stop. */
export function watchTheme(): () => void {
  const system = systemIsLight();
  const elsewhere = (event: StorageEvent) => (event.key === KEY || event.key === null) && apply();
  apply();
  system.addEventListener("change", apply);
  window.addEventListener("storage", elsewhere);
  return () => {
    system.removeEventListener("change", apply);
    window.removeEventListener("storage", elsewhere);
  };
}

export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
