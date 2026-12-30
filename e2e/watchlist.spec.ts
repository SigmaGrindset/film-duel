import type { Locator, Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { setPlace, type Place } from "@/server/library";
import { fake, NOTHING } from "../scripts/fake-services";
import { afterNewFilm, openTab, expect, expectNoSidewaysScroll, freshOwner, liked, lovedFilms, note, owner, test, undo } from "./helpers";

const watchlist = { state: "watchlist", tap: null, skipped: false } as const;
const articles = (page: Page) => page.getByRole("article");
const card = (page: Page, title: string) => page.getByRole("article", { name: title, exact: true });
const button = (where: Page | Locator, name: string) => where.getByRole("button", { name });
const titles = (page: Page) => articles(page).getByRole("heading", { level: 2 }).allTextContents();
const field = (page: Page) => page.getByRole("searchbox", { name: "Film title" });
const row = async (id: number) =>
  (await getPool().query("select state, tap, skipped, added_at from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0];

/** The owner has these films on the watchlist, the last id the newest, so the list shows the ids reversed. Others are given as `others`. */
async function onWatchlist(page: Page, ids: number[], others: Record<number, Place> = {}) {
  await freshOwner(page, { ...Object.fromEntries(ids.map((id) => [id, watchlist])), ...others });
  for (const [at, id] of ids.entries()) {
    await getPool().query("update library set added_at = $3 where owner_email = $1 and film_id = $2", [owner(), id, new Date(Date.UTC(2026, 0, 1 + at))]);
  }
}
async function search(page: Page, title: string) {
  await field(page).fill(title);
  await expect(page.getByText("Searching")).toHaveCount(0);
}
const result = (page: Page, title: string) => card(page, title);

test("an empty watchlist says how to fill it, and Add a film is there, also while loading", async ({ page }) => {
  await freshOwner(page);
  await page.goto("/watchlist");
  await expect(page.getByRole("link", { name: "Add a film" })).toBeVisible();
  await expect(page.getByText("Your watchlist is empty")).toBeVisible();
  await expect(page.getByText("Add films from For you, or search for a film")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Watchlist");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Newest" })).toHaveCount(0);
});

test("the list is newest first, with Watched and Remove, and no switch without a match", async ({ page }) => {
  await onWatchlist(page, [1, 2, 3]);
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(3);
  expect(await titles(page)).toEqual(["Film 3", "Film 2", "Film 1"]);
  await expect(page.getByRole("button", { name: "Best match" })).toHaveCount(0);
  const first = card(page, "Film 3");
  await expect(button(first, "Watched")).toBeVisible();
  await expect(button(first, "Remove")).toBeVisible();
  await expect(first.locator("img.poster")).toHaveAttribute("loading", "lazy");
  await expect(page.getByRole("link", { name: "Add a film" })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test("the switch changes the order: best match first, equal scores newest first, and back", async ({ page }) => {
  await freshOwner(page);
  const made = (id: number, score: number, day: number) => ({
    id, title: `Made up ${id}`, year: 2001, posterPath: null, runtime: 100, genres: ["Drama"], imdbId: "tt0000001", imdbRating: 7.4, premise: null, matches: [],
    score, addedAt: `2026-01-0${day}T10:00:00.000Z`,
  });
  await page.route("**/api/watchlist", (route) =>
    route.fulfill({ json: { cards: [made(1, 0.2, 4), made(2, 0.9, 3), made(3, 0.2, 2), made(4, 0, 1)] } }),
  );
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(4);
  expect(await titles(page)).toEqual(["Made up 1", "Made up 2", "Made up 3", "Made up 4"]);
  await expect(button(page, "Newest")).toHaveAttribute("aria-pressed", "true");
  await button(page, "Best match").click();
  await expect(button(page, "Best match")).toHaveAttribute("aria-pressed", "true");
  expect(await titles(page)).toEqual(["Made up 2", "Made up 1", "Made up 3", "Made up 4"]);
  // Leaving the tab and coming back keeps the choice.
  await openTab(page, "For you");
  await openTab(page, "Watchlist");
  await expect(articles(page)).toHaveCount(4);
  expect(await titles(page)).toEqual(["Made up 2", "Made up 1", "Made up 3", "Made up 4"]);
  await button(page, "Newest").click();
  expect(await titles(page)).toEqual(["Made up 1", "Made up 2", "Made up 3", "Made up 4"]);
});

test("Watched asks Meh, Liked, Loved or Skip in place of the buttons; Loved takes the card away, and the film is Loved in the database", async ({ page }) => {
  await onWatchlist(page, [1, 2, 3]);
  await page.goto("/watchlist");
  const mine = card(page, "Film 2");
  const watched = button(mine, "Watched");
  await expect(watched).toHaveAttribute("aria-expanded", "false");
  await watched.click();
  for (const name of ["Meh", "Liked", "Loved", "Skip"]) await expect(mine.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(watched).toHaveCount(0);
  await afterNewFilm(page);
  await button(mine, "Cancel").click();
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toHaveCount(0);
  await afterNewFilm(page);
  await watched.click();
  await afterNewFilm(page);
  await mine.getByRole("button", { name: "Loved", exact: true }).click();
  await expect(note(page)).toContainText("You loved Film 2");
  await expect(card(page, "Film 2")).toHaveCount(0);
  expect(await titles(page)).toEqual(["Film 3", "Film 1"]);
  await expect.poll(() => row(2)).toMatchObject({ state: "sorted", tap: "loved", skipped: false });
  // The message is gone at the next load, and the film is not on the list.
  await openTab(page, "For you");
  await openTab(page, "Watchlist");
  await expect(articles(page)).toHaveCount(2);
  await expect(note(page)).toHaveCount(0);
});

test("Remove takes the card away, and Undo brings it back in its place with its old date", async ({ page }) => {
  await onWatchlist(page, [1, 2, 3]);
  const before = (await row(2)).added_at;
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(3);
  await button(card(page, "Film 2"), "Remove").click();
  await expect(note(page)).toContainText("Film 2 is off your watchlist");
  expect(await titles(page)).toEqual(["Film 3", "Film 1"]);
  await expect.poll(() => row(2)).toMatchObject({ state: "none" });
  await undo(page).click();
  await expect(card(page, "Film 2")).toBeVisible();
  expect(await titles(page)).toEqual(["Film 3", "Film 2", "Film 1"]);
  await expect.poll(async () => (await row(2)).state).toBe("watchlist");
  expect((await row(2)).added_at).toEqual(before);
  // After a reload it still has its old place.
  await page.reload();
  await expect(articles(page)).toHaveCount(3);
  expect(await titles(page)).toEqual(["Film 3", "Film 2", "Film 1"]);
});

test("the next film's buttons are where the pressed ones were, and the last film gone says the list is empty, with Undo", async ({ page }) => {
  await onWatchlist(page, [1, 2, 3, 4, 5]);
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(5);
  const y = (await button(card(page, "Film 5"), "Remove").boundingBox())!.y;
  for (const id of [5, 4, 3, 2]) {
    await button(card(page, `Film ${id}`), "Remove").click();
    await expect(card(page, `Film ${id}`)).toHaveCount(0);
    expect((await button(card(page, `Film ${id - 1}`), "Remove").boundingBox())!.y).toBeCloseTo(y, 0);
    await afterNewFilm(page);
  }
  await button(card(page, "Film 1"), "Remove").click();
  await expect(page.getByText("Your watchlist is empty")).toBeVisible();
  await undo(page).click();
  await expect(card(page, "Film 1")).toBeVisible();
  await expect(note(page)).toContainText("Film 1 is back");
});

test("at the end of the list the next film's buttons are still in the same place, and after the last film nothing is under the finger", async ({ page }) => {
  await onWatchlist(page, [1, 2, 3, 4]);
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(4);
  const list = page.locator(".feed");
  await list.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  const remove = (id: number) => button(card(page, `Film ${id}`), "Remove");
  // The list is newest first, so Film 2 is the last but one. It is pressed where it is, as a finger would.
  const box = (await remove(2).boundingBox())!;
  const press = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await press();
  await expect(card(page, "Film 2")).toHaveCount(0);
  expect((await remove(1).boundingBox())!.y).toBeCloseTo(box.y, 0);
  await afterNewFilm(page);
  await press();
  await expect(card(page, "Film 1")).toHaveCount(0);
  await afterNewFilm(page);
  // The films left are in view, and the tabs can be tapped.
  await expect(remove(3)).toBeInViewport({ ratio: 1 });
  await page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: "For you" }).click({ trial: true });
  // Pressed once more: there is no film there now.
  await press();
  await page.waitForTimeout(300);
  expect(await titles(page)).toEqual(["Film 4", "Film 3"]);
  // Back at the top the list ends where its films end.
  await list.evaluate((el) => el.scrollTo(0, 0));
  await expect.poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(80);
  await undo(page).click();
  await expect(card(page, "Film 1")).toBeInViewport();
});

test("a film added in For you is on the watchlist when that tab is tapped right after", async ({ page }) => {
  await lovedFilms(page);
  await expect(articles(page).first()).toBeVisible();
  // Slows the save down, so the tap on the tab comes while it runs.
  await page.route("**/api/library/*", async (route) => {
    if (route.request().method() === "PUT") await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  const first = (await articles(page).first().getByRole("heading", { level: 2 }).textContent())!;
  await button(articles(page).first(), "+ Watchlist").click();
  await openTab(page, "Watchlist");
  await expect(card(page, first)).toBeVisible();
});

test("leaving the tab and coming back shows loading and then the fresh list", async ({ page }) => {
  await onWatchlist(page, [1], { 2: { state: "none", tap: null, skipped: false } });
  await page.goto("/watchlist");
  await expect(card(page, "Film 1")).toBeVisible();
  await openTab(page, "For you");
  await expect(page).toHaveURL(/for-you/);
  await setPlace(owner(), 2, watchlist);
  await openTab(page, "Watchlist");
  await expect(card(page, "Film 2")).toBeVisible();
  await expect(articles(page)).toHaveCount(2);
});

test("a very long title does not make the page scroll sideways", async ({ page }) => {
  await freshOwner(page);
  const long = "Supercalifragilisticexpialidocious".repeat(5);
  await page.route("**/api/watchlist", (route) =>
    route.fulfill({ json: { cards: [{ id: 1, title: long, year: 2001, posterPath: null, runtime: 100, genres: ["Drama"], imdbId: "tt0000001", imdbRating: 7.4, premise: null, matches: [], score: 0, addedAt: "2026-01-01T10:00:00.000Z" }] } }),
  );
  await page.goto("/watchlist");
  await expect(articles(page)).toHaveCount(1);
  await expectNoSidewaysScroll(page);
  await page.route("**/api/search?*", (route) => route.fulfill({ json: { films: [{ id: 1, title: long, year: 2001, posterPath: "/p1.jpg", place: "none" }, { id: 2, title: long, year: null, posterPath: null, place: "watchlist" }] } }));
  await page.goto("/watchlist/add");
  await field(page).fill("Super");
  await expect(articles(page)).toHaveCount(2);
  await expectNoSidewaysScroll(page);
});

test.describe("Add a film", () => {
  test("it opens empty with the cursor in the field, the Watchlist tab marked and a way back", async ({ page }) => {
    await freshOwner(page);
    await page.goto("/watchlist");
    await page.getByRole("link", { name: "Add a film" }).click();
    await expect(page).toHaveURL(/\/watchlist\/add$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add a film");
    await expect(field(page)).toBeFocused();
    await expect(field(page)).toHaveValue("");
    await expect(page.getByRole("link", { name: "Watchlist", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("link", { name: "Back to Watchlist" })).toBeVisible();
    await expect(articles(page)).toHaveCount(0);
    await page.getByRole("link", { name: "Back to Watchlist" }).click();
    await expect(page).toHaveURL(/\/watchlist$/);
    await expect(page.getByRole("heading", { level: 1, name: "Watchlist" })).toBeVisible();
  });

  test("a result shows poster, title and year, and what it is for the owner", async ({ page }) => {
    await freshOwner(page, { 1: liked, 2: watchlist, 3: { state: "hidden", tap: null, skipped: false } });
    await page.goto("/watchlist/add");
    await search(page, "Anything");
    await expect(articles(page)).toHaveCount(5);
    const seen = result(page, "Film 1");
    await expect(seen.getByText("Seen", { exact: true })).toBeVisible();
    await expect(seen.getByRole("button")).toHaveCount(0);
    await expect(seen.getByText("2000")).toBeVisible();
    await expect(seen.locator("img.poster")).toHaveAttribute("loading", "lazy");
    const listed = result(page, "Film 2");
    await expect(listed.getByText("On your watchlist")).toBeVisible();
    await expect(listed.getByRole("button")).toHaveCount(1);
    await expect(button(listed, "Seen it")).toBeVisible();
    for (const title of ["Film 3", "Film 4"]) {
      await expect(button(result(page, title), "Watchlist")).toBeVisible();
      await expect(button(result(page, title), "Seen it")).toBeVisible();
    }
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expectNoSidewaysScroll(page);
  });

  test("adding to the watchlist, then Back: the film is on top of the list", async ({ page }) => {
    await onWatchlist(page, [1, 2]);
    await page.goto("/watchlist");
    await expect(articles(page)).toHaveCount(2);
    await page.getByRole("link", { name: "Add a film" }).click();
    await search(page, "Film 4");
    await button(result(page, "Film 4"), "Watchlist").click();
    await expect(result(page, "Film 4").getByText("On your watchlist")).toBeVisible();
    await expect(button(result(page, "Film 4"), "Watchlist")).toHaveCount(0);
    await page.goBack();
    await expect(articles(page).first()).toBeVisible();
    await expect(card(page, "Film 4")).toBeVisible();
    expect(await titles(page)).toEqual(["Film 4", "Film 2", "Film 1"]);
    expect(await row(4)).toMatchObject({ state: "watchlist" });
  });

  test("Seen it with Loved shows Seen at once, and the film is Loved in the database", async ({ page }) => {
    await freshOwner(page, { 2: watchlist });
    await page.goto("/watchlist/add");
    await search(page, "Anything");
    const mine = result(page, "Film 2");
    await button(mine, "Seen it").click();
    await expect(button(mine, "Seen it")).toHaveAttribute("aria-expanded", "true");
    await mine.getByRole("button", { name: "Loved", exact: true }).click();
    await expect(mine.getByText("Seen", { exact: true })).toBeVisible();
    await expect(mine.getByRole("button")).toHaveCount(0);
    await expect.poll(() => row(2)).toMatchObject({ state: "sorted", tap: "loved", skipped: false });
  });

  test("a slow add shows 'Adding' on the watchlist, then the card on top, and nothing else moves", async ({ page }) => {
    await onWatchlist(page, [1, 2]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/library/*", async (route) => {
      if (route.request().method() === "POST") await gate;
      await route.continue();
    });
    await page.goto("/watchlist");
    await expect(articles(page)).toHaveCount(2);
    await page.getByRole("link", { name: "Add a film" }).click();
    await search(page, "Film 4");
    await button(result(page, "Film 4"), "Watchlist").click();
    await page.goBack();
    await expect(page.getByText("Adding Film 4")).toBeVisible();
    await expect(card(page, "Film 4")).toHaveCount(0);
    // A message and an open question are on screen when the film arrives.
    await button(card(page, "Film 1"), "Remove").click();
    await afterNewFilm(page);
    await button(card(page, "Film 2"), "Watched").click();
    release();
    await expect(card(page, "Film 4")).toBeVisible();
    await expect(page.getByText("Adding Film 4")).toHaveCount(0);
    expect(await titles(page)).toEqual(["Film 4", "Film 2"]);
    await expect(note(page)).toContainText("Film 1 is off your watchlist");
    await expect(card(page, "Film 2").getByRole("button", { name: "Loved", exact: true })).toBeVisible();
  });

  test("a title that is not found says so", async ({ page }) => {
    await freshOwner(page);
    await page.goto("/watchlist/add");
    await field(page).fill(NOTHING);
    await expect(page.getByText("No films found")).toBeVisible();
    await field(page).fill("");
    await expect(page.getByText("No films found")).toHaveCount(0);
  });

  test("Enter searches at once", async ({ page }) => {
    await freshOwner(page);
    await page.goto("/watchlist/add");
    let searches = 0;
    page.on("request", (r) => r.url().includes("/api/search") && searches++);
    await field(page).fill("Film 3");
    await field(page).press("Enter");
    await expect(card(page, "Film 3")).toBeVisible();
    expect(searches).toBe(1);
  });

  test("Enter closes the keyboard: the field loses focus, and the results stay", async ({ page }) => {
    await freshOwner(page);
    await page.goto("/watchlist/add");
    await field(page).fill("Film 3");
    await field(page).press("Enter");
    await expect(card(page, "Film 3")).toBeVisible();
    await expect(field(page)).not.toBeFocused();
    await expect(field(page)).toHaveValue("Film 3");
  });

  test("'On your watchlist' and 'Seen it' share one line", async ({ page }) => {
    await freshOwner(page, { 2: watchlist });
    await page.goto("/watchlist/add");
    await search(page, "Anything");
    const listed = result(page, "Film 2");
    const text = (await listed.getByText("On your watchlist").boundingBox())!;
    const seen = (await button(listed, "Seen it").boundingBox())!;
    expect(seen.y).toBeLessThan(text.y + text.height);
    expect(text.y).toBeLessThan(seen.y + seen.height);
    expect(seen.x).toBeGreaterThan(text.x + text.width - 1);
  });

  test.describe("the tap picker on a result", () => {
    /** The picker fits between the top of the list and the tabs. */
    async function expectInView(page: Page, picker: Locator) {
      const feed = (await page.locator(".feed").boundingBox())!;
      const tabs = (await page.locator(".tabs").boundingBox())!;
      const box = (await picker.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(feed.y - 0.5);
      expect(box.y + box.height).toBeLessThanOrEqual(Math.min(feed.y + feed.height, tabs.y) + 0.5);
    }

    test("Seen it on the last result in view opens the picker fully in view, above the tabs", async ({ page }) => {
      await freshOwner(page);
      await page.goto("/watchlist/add");
      await search(page, "Anything");
      await expect(articles(page)).toHaveCount(5);
      const feed = (await page.locator(".feed").boundingBox())!;
      // The last result whose button is fully in view: its picker would not fit under it.
      let last = 0;
      for (let at = 0; at < 5; at++) {
        const box = (await button(articles(page).nth(at), "Seen it").boundingBox())!;
        if (box.y + box.height <= feed.y + feed.height) last = at;
      }
      expect(last).toBeGreaterThan(0);
      const mine = articles(page).nth(last);
      await button(mine, "Seen it").click();
      const picker = mine.getByRole("group", { name: /How was/ });
      await expect(picker).toBeVisible();
      await expect.poll(async () => {
        const box = (await picker.boundingBox())!;
        return box.y + box.height <= Math.min(feed.y + feed.height, (await page.locator(".tabs").boundingBox())!.y) + 0.5;
      }).toBe(true);
      await expectInView(page, picker);
    });

    test("nothing scrolls when the picker already fits", async ({ page }) => {
      await freshOwner(page);
      await page.goto("/watchlist/add");
      await search(page, "Anything");
      await expect(articles(page)).toHaveCount(5);
      await button(articles(page).first(), "Seen it").click();
      await expect(articles(page).first().getByRole("group", { name: /How was/ })).toBeVisible();
      expect(await page.locator(".feed").evaluate((el) => el.scrollTop)).toBe(0);
    });
  });

  test("Watchlist, then Seen it with Loved while the first add is slow: the watchlist ends as the server holds it", async ({ page }) => {
    await freshOwner(page);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    // The server gets the first add at once, but its answer is held back, and the second add waits behind it.
    await page.route("**/api/library/*", async (route) => {
      if (route.request().method() !== "POST" || !first) return route.continue();
      first = false;
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    await page.goto("/watchlist");
    await page.getByRole("link", { name: "Add a film" }).click();
    await search(page, "Film 4");
    await button(result(page, "Film 4"), "Watchlist").click();
    await button(result(page, "Film 4"), "Seen it").click();
    await result(page, "Film 4").getByRole("button", { name: "Loved", exact: true }).click();
    await expect(result(page, "Film 4").getByText("Seen", { exact: true })).toBeVisible();
    await expect.poll(() => row(4)).toMatchObject({ state: "watchlist" });
    await page.goBack();
    await expect(page.getByText("Adding Film 4")).toBeVisible();
    await expect(card(page, "Film 4")).toBeVisible();
    release();
    // The first add ends, then the second: only the end of the last changes the screen.
    await expect(page.getByText("You loved Film 4")).toBeVisible();
    await expect(card(page, "Film 4")).toHaveCount(0);
    await expect(page.getByText("Adding Film 4")).toHaveCount(0);
    await expect(page.getByText("Couldn't add")).toHaveCount(0);
    await expect.poll(() => row(4)).toMatchObject({ state: "sorted", tap: "loved" });
    // Undo works as after Watched.
    await undo(page).click();
    await expect(card(page, "Film 4")).toBeVisible();
    await expect.poll(async () => (await row(4)).state).toBe("watchlist");
  });

  test.describe("when a request fails", () => {
    // The browser logs a failed request as an error, which is the point of these tests.
    test.use({ allowErrors: true });

    test("a failed add puts the result back and the watchlist says so, and Try again works", async ({ page }) => {
      await freshOwner(page);
      await page.route("**/api/library/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
      await page.goto("/watchlist/add");
      await search(page, "Film 4");
      await button(result(page, "Film 4"), "Watchlist").click();
      await expect(result(page, "Film 4").getByText("Not saved. Try again")).toBeVisible();
      await expect(button(result(page, "Film 4"), "Watchlist")).toBeVisible();
      await page.getByRole("link", { name: "Back to Watchlist" }).click();
      await expect(page.getByText("Couldn't add Film 4")).toBeVisible();
      expect(await row(4)).toBeUndefined();
      await page.unroute("**/api/library/*");
      await button(page, "Try again, Film 4").click();
      await expect(card(page, "Film 4")).toBeVisible();
      await expect(page.getByText("Couldn't add Film 4")).toHaveCount(0);
      expect(await row(4)).toMatchObject({ state: "watchlist" });
    });

    test("a failed add as seen shows on the watchlist too", async ({ page }) => {
      await freshOwner(page);
      await page.route("**/api/library/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
      await page.goto("/watchlist/add");
      await search(page, "Film 5");
      await button(result(page, "Film 5"), "Seen it").click();
      await result(page, "Film 5").getByRole("button", { name: "Liked", exact: true }).click();
      await expect(result(page, "Film 5").getByText("Not saved. Try again")).toBeVisible();
      await page.getByRole("link", { name: "Back to Watchlist" }).click();
      await expect(page.getByText("Couldn't add Film 5")).toBeVisible();
      // A new try that works from the search takes the row away.
      await page.unroute("**/api/library/*");
      await page.getByRole("link", { name: "Add a film" }).click();
      await search(page, "Film 5");
      await button(result(page, "Film 5"), "Seen it").click();
      await result(page, "Film 5").getByRole("button", { name: "Liked", exact: true }).click();
      await expect.poll(() => row(5)).toMatchObject({ state: "sorted", tap: "liked" });
      await page.getByRole("link", { name: "Back to Watchlist" }).click();
      await expect(page.getByText("Your watchlist is empty")).toBeVisible();
      await expect(page.getByText("Couldn't add Film 5")).toHaveCount(0);
    });

    test("when TMDB is down the search says it is unavailable, and Try again works when it is back", async ({ page }) => {
      await freshOwner(page);
      await page.goto("/watchlist/add");
      await fake({ down: true });
      try {
        await field(page).fill("Anything");
        await expect(page.getByText("Search is unavailable right now")).toBeVisible();
        await fake({});
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(articles(page)).toHaveCount(5);
      } finally {
        await fake({});
      }
    });

    test("with no connection the search says so", async ({ page }) => {
      await freshOwner(page);
      await page.goto("/watchlist/add");
      await page.route("**/api/search?*", (route) => route.abort());
      await field(page).fill("Anything");
      await expect(page.getByText("No connection")).toBeVisible();
    });
  });
});

test.describe("a save that fails", () => {
  test.use({ allowErrors: true });

  test("a failed save puts the card back with 'Not saved. Try again'", async ({ page }) => {
    await onWatchlist(page, [1, 2]);
    await page.goto("/watchlist");
    await expect(articles(page)).toHaveCount(2);
    await page.route("**/api/library/*", (route) => (route.request().method() === "PUT" ? route.abort() : route.continue()));
    await button(card(page, "Film 2"), "Remove").click();
    await expect(card(page, "Film 2").getByText("Not saved. Try again")).toBeVisible();
    await expect(button(card(page, "Film 2"), "Remove")).toBeVisible();
    expect((await row(2)).state).toBe("watchlist");
  });
});
