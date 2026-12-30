import type { Locator, Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { saveDuel } from "@/server/duels";
import { type Place } from "@/server/library";
import { expect, expectNoSidewaysScroll, freshOwner, loved, lovedFilms, note, openTab, owner, test, undo } from "./helpers";
import { loginCookies } from "./login";

const hiddenPlace: Place = { state: "hidden", tap: null, skipped: false };
const unranked = (tap: "meh" | "liked" | "loved"): Place => ({ state: "unranked", tap, skipped: false });
const button = (where: Page | Locator, name: string) => where.getByRole("button", { name, exact: true });
const fold = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}\\s*\\d+$`) });
const libraryRow = async (id: number) =>
  (await getPool().query("select state, tap, skipped from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0];
const minRating = async () => (await getPool().query("select min_rating from settings where owner_email = $1", [owner()])).rows[0]?.min_rating;
const choice = (page: Page, name: string) => page.getByRole("group", { name: "Minimum IMDb rating" }).getByRole("button", { name, exact: true });
const gear = (page: Page) => page.getByRole("link", { name: "Settings" });
const tmdbSentence = "This product uses the TMDB API but is not endorsed or certified by TMDB.";
const imdbSentence = "Information courtesy of IMDb (https://www.imdb.com). Used with permission.";

/** Settings is open, with these films in these places. */
async function settings(page: Page, places: Record<number, Place> = {}) {
  await freshOwner(page, places);
  await page.goto("/settings");
  await expect(page.getByRole("group", { name: "Minimum IMDb rating" })).toBeVisible();
}

test("the page: title, rating at 7.0, the two lists closed, Log out and the credits; the gear is marked and no tab is", async ({ page }) => {
  await settings(page, { 1: hiddenPlace, 2: hiddenPlace, 3: unranked("loved") });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await expect(gear(page)).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("navigation", { name: "Tabs" }).locator("[aria-current]")).toHaveCount(0);
  await expect(choice(page, "7.0")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("For you only shows films rated 7.0 or higher. Films without a rating are hidden too.")).toBeVisible();
  await expect(fold(page, "Hidden films")).toHaveAttribute("aria-expanded", "false");
  await expect(fold(page, "Films you don't rank")).toHaveAttribute("aria-expanded", "false");
  await expect(fold(page, "Hidden films")).toContainText("2");
  await expect(fold(page, "Films you don't rank")).toContainText("1");
  await expect(page.locator(".restore-row")).toHaveCount(0);
  await expect(button(page, "Log out")).toBeVisible();
  // The order of the parts.
  const order = await page.locator(".settings > section").evaluateAll((all) => all.map((s) => s.querySelector("h2, button, p")!.textContent!.replace(/\d+$/, "")));
  expect(order).toEqual(["Appearance", "Minimum IMDb rating", "Films you took out", "Log out", "Credits"]);
  await expectNoSidewaysScroll(page);
});

test("the gear is not marked on the other pages", async ({ page }) => {
  await freshOwner(page);
  await page.goto("/my-films");
  await expect(gear(page)).not.toHaveAttribute("aria-current", "page");
});

test("nothing hidden and every film ranked: a plain sentence in place of each button", async ({ page }) => {
  await settings(page);
  await expect(page.getByText("No hidden films", { exact: true })).toBeVisible();
  await expect(page.getByText("You rank every film you've sorted", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: /Hidden films|don't rank/ })).toHaveCount(0);
});

test.describe("the minimum rating", () => {
  test("off brings films below 7 or without a rating back in For you, and 7.5 takes them away again", async ({ page }) => {
    await lovedFilms(page);
    await expect(page.getByRole("article").first()).toBeVisible();
    const lower = async () =>
      ((await (await page.request.get("/api/suggestions")).json()).cards as { imdbRating: number | null }[]).filter((c) => c.imdbRating === null || c.imdbRating < 7).length;
    expect(await lower()).toBe(0);
    await gear(page).click();
    await expect(choice(page, "7.0")).toHaveAttribute("aria-pressed", "true");
    await choice(page, "Off").click();
    await expect(choice(page, "Off")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText("For you shows films with any rating.")).toBeVisible();
    await expect.poll(minRating).toBeNull();
    await expect.poll(lower).toBeGreaterThan(0);
    await choice(page, "7.5").click();
    await expect(page.getByText("For you only shows films rated 7.5 or higher. Films without a rating are hidden too.")).toBeVisible();
    await expect.poll(minRating).toBe(7.5);
    expect(await lower()).toBe(0);
  });

  test("tapping the current choice sends nothing", async ({ page }) => {
    await settings(page);
    let puts = 0;
    page.on("request", (r) => r.method() === "PUT" && r.url().includes("/api/settings") && puts++);
    await choice(page, "7.0").click();
    await page.waitForTimeout(300);
    expect(puts).toBe(0);
  });

  test.describe("when the save fails", () => {
    test.use({ allowErrors: true });
    test("the screen goes back with 'Not saved. Try again', which goes at the next tap", async ({ page }) => {
      await settings(page);
      let fail = true;
      await page.route("**/api/settings", (route) => (route.request().method() === "PUT" && fail ? route.fulfill({ status: 500 }) : route.continue()));
      await choice(page, "8.0").click();
      await expect(page.getByRole("alert").filter({ hasText: "Not saved. Try again" })).toBeVisible();
      await expect(choice(page, "7.0")).toHaveAttribute("aria-pressed", "true");
      expect(await minRating()).toBeUndefined();
      fail = false;
      await choice(page, "6.5").click();
      await expect(page.getByText("Not saved. Try again")).toHaveCount(0);
      await expect.poll(minRating).toBe(6.5);
    });
  });
});

test.describe("Hidden films", () => {
  test("a restored film leaves the list with a message at once, is no longer hidden, and is not in the list when the page is opened again; Undo hides it again", async ({ page }) => {
    await settings(page, { 1: hiddenPlace, 2: hiddenPlace });
    await fold(page, "Hidden films").click();
    await expect(fold(page, "Hidden films")).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".restore-row")).toHaveCount(2);
    const first = page.locator(".restore-row").first();
    await expect(first.getByText("Film 1", { exact: true })).toBeVisible();
    await expect(first.locator("img.poster, .poster").first()).toBeVisible();
    await button(page, "Restore, Film 1").click();
    await expect(note(page)).toContainText("Film 1 may be suggested again");
    await expect(page.locator(".restore-row")).toHaveCount(1);
    await expect(fold(page, "Hidden films")).toContainText("1");
    await expect.poll(() => libraryRow(1)).not.toMatchObject({ state: "hidden" });
    expect(await libraryRow(2)).toMatchObject({ state: "hidden" });
    // Reloading shows the list without it.
    await page.reload();
    await fold(page, "Hidden films").click();
    await expect(page.locator(".restore-row")).toHaveCount(1);
    await expect(page.getByText("Film 1", { exact: true })).toHaveCount(0);
  });

  test("Undo puts the film back as hidden and the number goes up again", async ({ page }) => {
    await settings(page, { 1: hiddenPlace });
    await fold(page, "Hidden films").click();
    await button(page, "Restore, Film 1").click();
    await expect.poll(() => libraryRow(1)).not.toMatchObject({ state: "hidden" });
    await expect(page.getByText("No hidden films", { exact: true })).toBeVisible();
    await undo(page).click();
    await expect(fold(page, "Hidden films")).toContainText("1");
    await expect(page.locator(".restore-row")).toHaveCount(1);
    await expect.poll(() => libraryRow(1)).toMatchObject({ state: "hidden" });
  });

  test.describe("when the save fails", () => {
    test.use({ allowErrors: true });
    test("a failed Restore puts the film back with 'Not saved. Try again'", async ({ page }) => {
      await settings(page, { 1: hiddenPlace });
      await fold(page, "Hidden films").click();
      await page.route("**/api/library/*", (route) => route.abort());
      await button(page, "Restore, Film 1").click();
      await expect(page.locator(".restore-row")).toHaveCount(1);
      await expect(page.getByRole("alert").filter({ hasText: "Not saved. Try again" })).toBeVisible();
      await expect(fold(page, "Hidden films")).toContainText("1");
      expect(await libraryRow(1)).toMatchObject({ state: "hidden" });
    });
  });
});

test.describe("Films you don't rank", () => {
  test("each shows its answer in words; Restore sorts it with that answer, and Undo takes it out again with it", async ({ page }) => {
    await settings(page, { 1: unranked("loved"), 2: unranked("meh"), 3: unranked("liked") });
    await fold(page, "Films you don't rank").click();
    const rows = page.locator(".restore-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.filter({ hasText: "Film 1" }).getByText("Loved", { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: "Film 2" }).getByText("Meh", { exact: true })).toBeVisible();
    await expect(rows.filter({ hasText: "Film 3" }).getByText("Liked", { exact: true })).toBeVisible();
    await button(page, "Restore, Film 2").click();
    await expect(note(page)).toContainText("Film 2 is in your ranking again");
    await expect(fold(page, "Films you don't rank")).toContainText("2");
    await expect.poll(() => libraryRow(2)).toMatchObject({ state: "sorted", tap: "meh" });
    await undo(page).click();
    await expect(fold(page, "Films you don't rank")).toContainText("3");
    await expect.poll(() => libraryRow(2)).toMatchObject({ state: "unranked", tap: "meh" });
  });

  test("a film taken out in My films, with duels behind it, is back exactly where it was after Restore", async ({ page }) => {
    await freshOwner(page, { 1: loved, 2: loved, 3: loved, 4: loved });
    await saveDuel(owner(), { id: crypto.randomUUID(), a: 2, b: 1, winner: "a" });
    await saveDuel(owner(), { id: crypto.randomUUID(), a: 3, b: 2, winner: "a" });
    await saveDuel(owner(), { id: crypto.randomUUID(), a: 4, b: 3, winner: "b" });
    const ranking = async () => ((await (await page.request.get("/api/my-films")).json()).ranking as { id: number }[]).map((f) => f.id);
    const before = await ranking();
    expect(before).toHaveLength(4);
    expect(before).not.toEqual([1, 2, 3, 4]);
    const taken = before[1];
    await page.goto("/my-films");
    await page.getByRole("button", { name: new RegExp(`^2\\. Film ${taken},`) }).click();
    await button(page, "Don't rank it").click();
    await expect.poll(() => libraryRow(taken)).toMatchObject({ state: "unranked" });
    expect(await ranking()).not.toContain(taken);
    await gear(page).click();
    await fold(page, "Films you don't rank").click();
    await button(page, `Restore, Film ${taken}`).click();
    await expect.poll(() => libraryRow(taken)).toMatchObject({ state: "sorted", tap: "loved" });
    expect(await ranking()).toEqual(before);
    await openTab(page, "My films");
    await expect(page.getByRole("button", { name: new RegExp(`^2\\. Film ${taken},`) })).toBeVisible();
  });

  test("opening the page again closes the lists", async ({ page }) => {
    await settings(page, { 1: hiddenPlace, 2: unranked("liked") });
    await fold(page, "Hidden films").click();
    await fold(page, "Films you don't rank").click();
    await openTab(page, "For you");
    await gear(page).click();
    await expect(fold(page, "Hidden films")).toHaveAttribute("aria-expanded", "false");
    await expect(fold(page, "Films you don't rank")).toHaveAttribute("aria-expanded", "false");
  });
});

test.describe("Log out", () => {
  test("it returns to the login, which is still there after a reload, and another login is not ended", async ({ page, request }) => {
    await settings(page);
    // A second login of the same owner, as another test would hold.
    const cookies = await loginCookies(owner());
    const other = { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") };
    expect((await request.get("/api/settings", { headers: other })).status()).toBe(200);
    await button(page, "Log out").click();
    await expect(button(page, "Log in with Google")).toBeVisible();
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await expect(button(page, "Log in with Google")).toBeVisible();
    expect((await page.request.get("/api/settings")).status()).toBe(401);
    expect((await request.get("/api/settings", { headers: other })).status()).toBe(200);
  });

  test("a save still running when Log out is tapped reaches the server first", async ({ page }) => {
    await settings(page);
    const seen: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "PUT" && r.url().includes("/api/settings")) seen.push("save");
      if (r.url().includes("/api/auth/sign-out")) seen.push("sign-out");
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/settings", async (route) => {
      if (route.request().method() === "PUT") await gate;
      await route.continue();
    });
    await choice(page, "6.0").click();
    await expect.poll(() => seen).toEqual(["save"]);
    await button(page, "Log out").click();
    await expect(button(page, "Logging out")).toBeDisabled();
    await page.waitForTimeout(400);
    expect(seen).toEqual(["save"]);
    release();
    await expect(button(page, "Log in with Google")).toBeVisible();
    expect(seen).toEqual(["save", "sign-out"]);
    expect(await minRating()).toBe(6);
  });

  test.describe("when it fails", () => {
    test.use({ allowErrors: true });
    test("it says so as an alert, the button works again, and the second try logs out", async ({ page }) => {
      await settings(page);
      let fail = true;
      await page.route("**/api/auth/sign-out", (route) => (fail ? route.fulfill({ status: 500 }) : route.continue()));
      await button(page, "Log out").click();
      await expect(page.getByRole("alert").filter({ hasText: "Couldn't log out. Try again" })).toBeVisible();
      await expect(button(page, "Log out")).toBeEnabled();
      fail = false;
      await button(page, "Log out").click();
      await expect(button(page, "Log in with Google")).toBeVisible();
    });
  });
});

test.describe("Credits", () => {
  const credits = async (page: Page) => {
    await expect(page.getByRole("heading", { level: 2, name: "Credits" })).toBeVisible();
    await expect(page.locator(".credits p").nth(0)).toHaveText(tmdbSentence);
    await expect(page.locator(".credits p").nth(1)).toHaveText(imdbSentence);
    const logo = page.getByRole("img", { name: "TMDB", exact: true });
    await expect(logo).toBeVisible();
    await expect.poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
    const box = (await logo.boundingBox())!;
    expect(Math.round(box.width)).toBe(120);
    expect(box.width / box.height).toBeCloseTo(273.42 / 35.52, 1);
    const link = page.getByRole("link", { name: "https://www.imdb.com" });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noreferrer");
  };

  test("both sentences exactly and the logo loaded", async ({ page }) => {
    await settings(page);
    await credits(page);
    const sizes = await page.locator(".credits p").evaluateAll((all) => all.map((p) => parseFloat(getComputedStyle(p).fontSize)));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
  });

  test.describe("when the settings cannot be read", () => {
    test.use({ allowErrors: true });
    test("Log out and the credits are there, with the error and Try again", async ({ page }) => {
      await freshOwner(page);
      await page.route("**/api/settings", (route) => route.abort());
      await page.goto("/settings");
      await expect(page.getByRole("alert").filter({ hasText: "Couldn't load your settings. Check your connection." })).toBeVisible();
      await expect(button(page, "Log out")).toBeVisible();
      await credits(page);
      await expect(choice(page, "7.0")).toHaveCount(0);
      await page.unroute("**/api/settings");
      await button(page, "Try again").click();
      await expect(choice(page, "7.0")).toHaveAttribute("aria-pressed", "true");
    });

    test("Log out and the credits are there while it loads", async ({ page }) => {
      await freshOwner(page);
      await page.route("**/api/settings", () => {});
      await page.goto("/settings");
      await expect(page.getByText("Loading your settings")).toBeVisible();
      await expect(button(page, "Log out")).toBeVisible();
      await credits(page);
    });

    test("with older data: the older data and Offline, Log out and the credits", async ({ page }) => {
      await settings(page, { 1: hiddenPlace });
      await openTab(page, "For you");
      await page.route("**/api/settings", (route) => route.abort());
      await gear(page).click();
      await expect(page.getByRole("status").filter({ hasText: "Offline" })).toBeVisible();
      await expect(choice(page, "7.0")).toHaveAttribute("aria-pressed", "true");
      await expect(fold(page, "Hidden films")).toContainText("1");
      await expect(button(page, "Log out")).toBeVisible();
      await credits(page);
    });
  });
});

test.describe("on a phone", () => {
  test("all six choices fit in one row, every tap area is 48px, and a very long title does not scroll sideways", async ({ page }) => {
    await freshOwner(page);
    const long = "Supercalifragilisticexpialidocious".repeat(4);
    const wordy = "The Extraordinarily Long and Winding Title of a Film That Goes On and On and On Forever and Ever";
    const film = (id: number, title: string) => ({ id, title, year: 1999, posterPath: null });
    await page.route("**/api/settings", (route) =>
      route.request().method() === "GET"
        ? route.fulfill({ json: { minRating: 7, hidden: [film(1, long), film(2, wordy)], unranked: [{ ...film(3, long), tap: "liked" }, { ...film(4, wordy), tap: "meh" }] } })
        : route.continue(),
    );
    await page.goto("/settings");
    await expect(choice(page, "7.0")).toBeVisible();
    const choices = await page.getByRole("group", { name: "Minimum IMDb rating" }).getByRole("button").all();
    expect(choices).toHaveLength(6);
    const boxes = await Promise.all(choices.map((c) => c.boundingBox().then((b) => b!)));
    for (const b of boxes) {
      expect(b.height).toBeGreaterThanOrEqual(48);
      expect(b.width).toBeGreaterThanOrEqual(40);
      expect(b.y).toBe(boxes[0].y);
      expect(b.x + b.width).toBeLessThanOrEqual(360);
    }
    await fold(page, "Hidden films").click();
    await fold(page, "Films you don't rank").click();
    await expect(page.locator(".restore-row")).toHaveCount(4);
    await expectNoSidewaysScroll(page);
    const feed = page.locator(".feed");
    expect(await feed.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    for (const target of [fold(page, "Hidden films"), fold(page, "Films you don't rank"), button(page, "Log out"), ...(await page.getByRole("button", { name: /^Restore/ }).all())]) {
      expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    for (const row of await page.locator(".restore-row").all()) {
      expect((await row.boundingBox())!.height).toBeLessThanOrEqual(84);
      const [scrollW, clientW] = await row.evaluate((el) => [el.scrollWidth, el.clientWidth]);
      expect(scrollW).toBeLessThanOrEqual(clientW);
    }
    await button(page, "Restore, " + long).first().click();
    await expectNoSidewaysScroll(page);
  });
});
