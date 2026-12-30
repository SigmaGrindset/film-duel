import { getPool } from "@/server/db";
import { expect, freshOwner, openTab, test } from "./helpers";

const NAMES = { "/": "Duel", "/for-you": "For you", "/watchlist": "Watchlist", "/watchlist/add": "Watchlist", "/my-films": "My films", "/my-films/add": "My films", "/settings": undefined };
const addresses = Object.entries(NAMES);
const login = (page: import("@playwright/test").Page) => page.getByRole("button", { name: "Log in with Google" });
const tabsLink = (page: import("@playwright/test").Page, name: string) => page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name, exact: true });

test("a tap on a tab never puts \"Opening your films\" on screen", async ({ page }) => {
  await freshOwner(page);
  await expect(page.getByText("0/210")).toBeVisible();
  // Watches every change from now on: looking once could miss a text that is there for 300 ms.
  await page.evaluate(() => {
    const w = window as unknown as { seen: boolean };
    const look = () => document.body.textContent?.includes("Opening your films") && (w.seen = true);
    w.seen = false;
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  for (const name of ["For you", "Watchlist", "My films", "Duel", "My films", "For you", "Duel"] as const) await openTab(page, name);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { seen: boolean }).seen)).toBe(false);
});

test("the right tab is marked in the first HTML of each address", async ({ page }) => {
  await freshOwner(page);
  for (const [path, name] of addresses) {
    const html = await (await page.request.get(path)).text();
    expect(html, path).toContain("Opening your films");
    const navs = html.match(/<nav class="tabs"[\s\S]*?<\/nav>/g)!;
    // The frame that shows while the login is checked, and the page's own.
    expect(navs.length, path).toBeGreaterThanOrEqual(1);
    for (const nav of navs) {
      const marked = [...nav.matchAll(/<a [^>]*aria-current="page"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => m[1].replace(/<[^>]*>/g, ""));
      expect(marked, path).toEqual(name ? [name] : []);
    }
  }
});

test.describe("when the login has ended in the middle", () => {
  test.use({ allowErrors: true });

  for (const [from, to] of [["/", "For you"], ["/", "Watchlist"], ["/", "My films"], ["/for-you", "Duel"]] as const) {
    test(`a tap on ${to} from ${from} ends at the login`, async ({ page, context }) => {
      await freshOwner(page);
      if (from !== "/") await page.goto(from);
      // Let the page finish its own reads first: one that is still on its way would meet the ended login by itself.
      await expect(page.getByRole("navigation", { name: "Tabs" })).toBeVisible();
      await page.waitForLoadState("networkidle");
      await context.clearCookies();
      await tabsLink(page, to).click();
      await expect(login(page)).toBeVisible();
      await expect(page).toHaveURL("/");
      await expect(page.getByRole("navigation")).toHaveCount(0);
    });
  }
});

test.describe("when the database fails", () => {
  test.use({ allowErrors: true });

  test("opening any address shows the error page", async ({ page }) => {
    await freshOwner(page);
    const pool = getPool();
    await pool.query("alter table session rename to session_away");
    try {
      for (const [path] of [addresses[0], addresses[3]]) {
        await page.goto(path);
        await expect(page.getByRole("heading", { name: "Can't load right now" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      }
    } finally {
      await pool.query("alter table session_away rename to session");
    }
  });
});
