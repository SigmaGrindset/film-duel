import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

type Listener = (event: { key?: string | null }) => void;

/** Just enough of a browser: the page's `data-theme`, the bar's colour, what is kept, and whether the device is light. */
function browser({ light = false, kept = {} as Record<string, string>, full = false } = {}) {
  const store = new Map(Object.entries(kept));
  const page = { dataset: {} as Record<string, string> };
  const bar = { content: "" };
  const listeners = { device: new Set<Listener>(), storage: new Set<Listener>() };
  const device = {
    matches: light,
    addEventListener: (_: string, f: Listener) => listeners.device.add(f),
    removeEventListener: (_: string, f: Listener) => listeners.device.delete(f),
  };
  const matchMedia = () => device;
  const localStorage = {
    getItem: (key: string) => {
      if (full) throw new Error("blocked");
      return store.get(key) ?? null;
    },
    setItem: (key: string, value: string) => {
      if (full) throw new Error("blocked");
      store.set(key, value);
    },
  };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("matchMedia", matchMedia);
  vi.stubGlobal("window", {
    matchMedia,
    addEventListener: (_: string, f: Listener) => listeners.storage.add(f),
    removeEventListener: (_: string, f: Listener) => listeners.storage.delete(f),
  });
  vi.stubGlobal("document", {
    documentElement: page,
    querySelector: () => ({ setAttribute: (_: string, value: string) => void (bar.content = value) }),
  });
  return {
    store, page, bar, listeners,
    deviceTurns(isLight: boolean) {
      device.matches = isLight;
      listeners.device.forEach((f) => f({}));
    },
    otherTab(key: string | null) {
      listeners.storage.forEach((f) => f({ key }));
    },
  };
}

let theme: typeof import("./theme");
beforeEach(async () => {
  vi.resetModules();
  theme = await import("./theme");
});
afterEach(() => vi.unstubAllGlobals());

const KEY = "film-duel-theme";

test("it starts dark, also on a light device", () => {
  const { page, bar } = browser({ light: true });
  theme.watchTheme();
  expect(theme.getTheme()).toBe("dark");
  expect(theme.isLight()).toBe(false);
  expect(page.dataset.theme).toBeUndefined();
  expect(bar.content).toBe(theme.darkBar);
});

test("choosing light shows it, colours the browser's bar and keeps it; dark puts it back", () => {
  const { page, bar, store } = browser();
  theme.setTheme("light");
  expect(page.dataset.theme).toBe("light");
  expect(bar.content).toBe("#f3f2f6");
  expect(store.get(KEY)).toBe("light");
  theme.setTheme("dark");
  expect(page.dataset.theme).toBeUndefined();
  expect(bar.content).toBe(theme.darkBar);
  expect(store.get(KEY)).toBe("dark");
});

test("same as device follows the device, the other choices don't", () => {
  const { page, deviceTurns } = browser();
  theme.watchTheme();
  theme.setTheme("system");
  expect(page.dataset.theme).toBeUndefined();
  deviceTurns(true);
  expect(page.dataset.theme).toBe("light");
  theme.setTheme("dark");
  deviceTurns(false);
  deviceTurns(true);
  expect(page.dataset.theme).toBeUndefined();
});

test("a change in another tab is taken over, another key is not a change", () => {
  const { page, store, otherTab } = browser();
  const heard = vi.fn();
  theme.watchTheme();
  const stop = theme.subscribe(heard);
  store.set(KEY, "light");
  otherTab("something-else");
  expect(heard).not.toHaveBeenCalled();
  otherTab(KEY);
  expect(heard).toHaveBeenCalledTimes(1);
  expect(page.dataset.theme).toBe("light");
  stop();
  store.clear();
  otherTab(null);
  expect(page.dataset.theme).toBeUndefined();
  expect(heard).toHaveBeenCalledTimes(1);
});

test("watching stops", () => {
  const { listeners } = browser();
  theme.watchTheme()();
  expect(listeners.device.size + listeners.storage.size).toBe(0);
});

test("a browser that keeps nothing still switches until the page is loaded again", () => {
  const { page } = browser({ full: true });
  theme.watchTheme();
  expect(theme.getTheme()).toBe("dark");
  theme.setTheme("light");
  expect(theme.getTheme()).toBe("light");
  expect(page.dataset.theme).toBe("light");
});

test("a kept value that makes no sense is dark", () => {
  browser({ kept: { [KEY]: "purple" } });
  expect(theme.getTheme()).toBe("dark");
});

describe("the script in the page's head says the same", () => {
  for (const kept of [undefined, "dark", "light", "system", "purple"]) {
    for (const light of [false, true]) {
      test(`${kept ?? "nothing"} kept, ${light ? "light" : "dark"} device`, () => {
        const { page } = browser({ light, kept: kept ? { [KEY]: kept } : {} });
        new Function(theme.themeScript)();
        expect(page.dataset.theme).toBe(theme.isLight() ? "light" : undefined);
      });
    }
  }

  test("nothing breaks when the browser keeps nothing", () => {
    const { page } = browser({ full: true });
    new Function(theme.themeScript)();
    expect(page.dataset.theme).toBeUndefined();
  });
});
