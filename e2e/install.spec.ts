import type { Page } from "@playwright/test";
import { duelingStarted, expect, freshOwner, halves, openTab, savedDuels, test } from "./helpers";

// The only spec where the service worker runs.
test.use({ serviceWorkers: "allow", allowErrors: true });

const offlineHeading = (page: Page) => page.getByRole("heading", { name: "You're offline" });

/** Opens the app once, as the owner, and waits until the service worker has stored its files and runs the page. */
async function visited(page: Page) {
  await freshOwner(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

/** Everything in every cache, as paths. */
const stored = (page: Page) =>
  page.evaluate(async () => {
    const all: string[] = [];
    for (const name of await caches.keys()) for (const request of await (await caches.open(name)).keys()) all.push(new URL(request.url).pathname);
    return all;
  });

/** The size written in a PNG file's header. */
const pngSize = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

test("the manifest is linked, and its three icons load with the size they say", async ({ page }) => {
  await page.goto("/offline");
  const href = await page.locator("link[rel=manifest]").getAttribute("href");
  const manifest = await (await page.request.get(href!)).json();
  expect(manifest).toMatchObject({ name: "Film Duel", short_name: "Film Duel", display: "standalone", start_url: "/", id: "/", lang: "en" });
  expect(manifest.icons.map((i: { sizes: string; purpose?: string }) => `${i.sizes} ${i.purpose ?? "any"}`).sort()).toEqual(["192x192 any", "512x512 any", "512x512 maskable"]);
  for (const icon of manifest.icons) {
    const res = await page.request.get(icon.src);
    expect(res.status()).toBe(200);
    expect(icon.type).toBe("image/png");
    const [width] = icon.sizes.split("x").map(Number);
    expect(pngSize(await res.body())).toEqual({ width, height: width });
  }
  // The browser tab and the home screen use the drawing and the 192 icon.
  await expect(page.locator("link[rel=icon][href$='icon.svg']")).toHaveCount(1);
  await expect(page.locator("link[rel=apple-touch-icon]")).toHaveAttribute("href", /icon-192\.png/);
});

test("the offline page needs no login and is kept out of search", async ({ page }) => {
  await page.goto("/offline");
  await expect(offlineHeading(page)).toBeVisible();
  await expect(page.getByText("Film Duel needs a connection. Duel answers you already gave are kept on this device and sent when you're back online.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Log in/ })).toHaveCount(0);
  await expect(page.locator("meta[name=robots]")).toHaveAttribute("content", /noindex/);
});

test("with no connection, any page of the app opens the offline page with its styles", async ({ page, context }) => {
  await visited(page);
  await context.setOffline(true);
  for (const path of ["/", "/my-films"]) {
    await page.goto(path);
    await expect(offlineHeading(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/offline");
    const look = await page.evaluate(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      heading: parseFloat(getComputedStyle(document.querySelector("h1")!).fontSize),
      button: getComputedStyle(document.querySelector("button.primary")!).backgroundColor,
    }));
    expect(look.background).toBe("rgb(11, 11, 15)");
    expect(look.heading).toBeGreaterThan(60);
    expect(look.button).not.toBe("rgba(0, 0, 0, 0)");
  }
});

test("Try again stays while there is no connection, and the page goes to / by itself when it is back", async ({ page, context }) => {
  await visited(page);
  await context.setOffline(true);
  await page.goto("/watchlist");
  await expect(offlineHeading(page)).toBeVisible();
  const pages = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Try again" }).click();
    await page.waitForTimeout(700);
    await expect(offlineHeading(page)).toBeVisible();
    expect(new URL(page.url()).pathname).toBe("/offline");
  }
  // However often it was tapped, there is one offline page to replace.
  expect(await page.evaluate(() => history.length)).toBe(pages);
  await context.setOffline(false);
  await page.waitForURL((url) => url.pathname === "/");
  await expect(offlineHeading(page)).toHaveCount(0);
  // The offline page replaced itself: Back does not return to it.
  await page.goBack();
  expect(new URL(page.url()).pathname).not.toBe("/offline");
});

test("Try again opens / when there is a connection", async ({ page }) => {
  await visited(page);
  await page.goto("/offline");
  await page.getByRole("button", { name: "Try again" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(offlineHeading(page)).toHaveCount(0);
});

test("only the offline page, the app's static files and the icons are ever stored", async ({ page }) => {
  await visited(page);
  for (const tab of ["For you", "Watchlist", "My films"] as const) await openTab(page, tab);
  await page.goto("/settings");
  await page.goto("/");
  const all = await stored(page);
  expect(all).toContain("/offline");
  for (const icon of ["icon-192.png", "icon-512.png", "icon-maskable-512.png"]) expect(all).toContain(`/icons/${icon}`);
  expect(all.some((path) => path.startsWith("/_next/static/"))).toBe(true);
  expect(all.filter((path) => path !== "/offline" && !path.startsWith("/_next/static/") && !path.startsWith("/icons/"))).toEqual([]);
  expect(all.some((path) => path.startsWith("/api/"))).toBe(false);
});

test("a server error for a page is shown as it is, not replaced by the offline page", async ({ page }) => {
  await visited(page);
  const response = await page.goto("/there-is-no-such-page");
  expect(response!.status()).toBe(404);
  expect(new URL(page.url()).pathname).toBe("/there-is-no-such-page");
  await expect(offlineHeading(page)).toHaveCount(0);
});

test("the service worker leaves the API alone: with no connection a request fails, it does not get the offline page", async ({ page, context }) => {
  await visited(page);
  await context.setOffline(true);
  expect(await page.evaluate(() => fetch("/api/duels").then(() => "answered", () => "failed"))).toBe("failed");
});

test("a duel answer given before the connection was lost arrives after it is back, through the offline page", async ({ page, context }) => {
  await duelingStarted(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(halves(page)).toHaveCount(2);
  await context.setOffline(true);
  // In this test setup the offline mode did not stop the send of an answer while a service worker runs, so the page's sends fail here.
  await page.evaluate(() => {
    const real = window.fetch;
    window.fetch = (input, init) => (init?.method === "POST" ? Promise.reject(new TypeError("Failed to fetch")) : real(input, init));
  });
  await page.getByRole("button", { name: "Can't decide", exact: true }).click();
  await expect(page.getByRole("status")).toHaveText("Offline");
  await page.goto("/my-films");
  await expect(offlineHeading(page)).toBeVisible();
  expect(await savedDuels()).toEqual([]);
  await context.setOffline(false);
  await page.waitForURL((url) => url.pathname === "/");
  await expect.poll(async () => (await savedDuels()).map((d) => d.winner), { timeout: 10_000 }).toEqual(["draw"]);
});
