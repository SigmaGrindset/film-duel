import type { Locator, Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { forgetSuggestions, expect, expectNoSidewaysScroll, firstFilms, freshOwner, liked, loved, lovedFilms, noMinimumRating, owner, test } from "./helpers";

const cards = (page: Page) => page.getByRole("article");
const card = (page: Page, title: string) => page.getByRole("article", { name: title, exact: true });
const button = (where: Page | Locator, name: string) => where.getByRole("button", { name });
const place = async (id: number) =>
  (await getPool().query("select state, tap, skipped from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0];

/** The suggestions the server gives now. */
const suggestions = async (page: Page): Promise<{ id: number; title: string; matches: string[]; premise: string | null }[]> =>
  (await (await page.request.get("/api/suggestions")).json()).cards;

/** A list the page gets instead of the server's. */
async function listOf(page: Page, list: object[]) {
  await freshOwner(page);
  await page.route("**/api/suggestions", (route) =>
    route.request().method() === "GET" ? route.fulfill({ json: { cards: list, loved: 8, complete: true } }) : route.continue(),
  );
  await page.goto("/for-you");
}
const made = (id: number, extra: object = {}) => ({
  id, title: `Made up ${id}`, year: 2001, posterPath: `/p${id}.jpg`, runtime: 100, genres: ["Drama"], imdbRating: 7.4, premise: "A woman moves.", matches: ["Fav"], ...extra,
});

/** Holds the answer of the refresh until `release()`, so "Finding films for you" cannot be gone before the test has seen it. */
async function holdRefresh(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/suggestions/refresh", async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

test("fewer than 5 Loved: how many there are, and nothing is fetched", async ({ page }) => {
  const ids = await firstFilms(3);
  await freshOwner(page, Object.fromEntries(ids.map((id) => [id, loved])));
  let refreshes = 0;
  page.on("request", (r) => r.url().includes("/api/suggestions/refresh") && refreshes++);
  await page.goto("/for-you");
  await expect(page.getByText("Love 5 films to get suggestions")).toBeVisible();
  await expect(page.getByText("You have 3")).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  expect(refreshes).toBe(0);
});

test("the first visit says it is finding films, then shows cards, and the only heading is For you", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  await forgetSuggestions();
  const release = await holdRefresh(page);
  await page.goto("/for-you");
  await expect(page.getByText("Finding films for you")).toBeVisible();
  release();
  await expect(cards(page).first()).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("For you");
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(cards(page).first().getByRole("heading", { level: 2 })).toBeVisible();
  await expectNoSidewaysScroll(page);
});

test("the names of the matches show only after a tap", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  const toggle = button(mine, "Matches");
  await expect(toggle).toHaveText(first.matches.length === 1 ? "Matches 1 favourite" : `Matches ${first.matches.length} favourites`);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("body")).not.toContainText(first.matches[0]);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(mine).toContainText(first.matches[0]);
  await toggle.click();
  await expect(mine).not.toContainText(first.matches[0]);
});

test("the page has no overview, and a card says what it is built from", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const first = cards(page).first();
  await expect(first).toContainText(/\d\.\d/);
  await expect(first).toContainText("IMDb");
  await expect(first.locator("img.poster")).toHaveAttribute("loading", "lazy");
  expect(await (await page.request.get("/api/suggestions")).text()).not.toContain("overview");
});

test("+ Watchlist replaces the card with a row in its place, Undo brings it back, and both are saved", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first, second] = await suggestions(page);
  await button(card(page, first.title), "+ Watchlist").click();
  await expect(card(page, first.title)).toHaveCount(0);
  const row = page.getByText(`${first.title} is on your watchlist`);
  await expect(row).toBeVisible();
  // The next card is still where it was: below the row.
  await expect(card(page, second.title)).toBeVisible();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "watchlist" });
  await button(page, `Undo, ${first.title}`).click();
  await expect(card(page, first.title)).toBeVisible();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
});

test("Seen it opens Meh, Liked, Loved and Skip in the card, and closes when tapped again", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  const seen = button(mine, "Seen it");
  await expect(seen).toHaveAttribute("aria-expanded", "false");
  await seen.click();
  await expect(seen).toHaveAttribute("aria-expanded", "true");
  for (const name of ["Meh", "Liked", "Loved", "Skip"]) await expect(mine.getByRole("button", { name, exact: true })).toBeVisible();
  await seen.click();
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toHaveCount(0);
  await seen.click();
  await mine.getByRole("button", { name: "Loved", exact: true }).click();
  await expect(page.getByText(`You loved ${first.title}`)).toBeVisible();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "sorted", tap: "loved", skipped: false });
  await button(page, `Undo, ${first.title}`).click();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
});

test("Seen it, Skip saves it unsorted and skipped", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  await button(mine, "Seen it").click();
  await mine.getByRole("button", { name: "Skip", exact: true }).click();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "unsorted", tap: null, skipped: true });
});

test("Undo after Seen it was opened and the film then declined brings the card back with the picker closed", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  await button(mine, "Seen it").click();
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toBeVisible();
  await button(mine, "Not interested").click();
  await button(page, `Undo, ${first.title}`).click();
  await expect(mine).toBeVisible();
  await expect(button(mine, "Seen it")).toHaveAttribute("aria-expanded", "false");
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toHaveCount(0);
});

test("Not interested hides the film and can be undone", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  await button(card(page, first.title), "Not interested").click();
  await expect(card(page, first.title)).toHaveCount(0);
  await expect.poll(() => place(first.id)).toMatchObject({ state: "hidden" });
  await button(page, `Undo, ${first.title}`).click();
  await expect(card(page, first.title)).toBeVisible();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
});

test("a film answered is gone after the next load", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  await button(card(page, first.title), "+ Watchlist").click();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "watchlist" });
  await page.reload();
  await expect(cards(page).first()).toBeVisible();
  await expect(card(page, first.title)).toHaveCount(0);
  await expect(page.getByText(`${first.title} is on your watchlist`)).toHaveCount(0);
});

test("Hide this description removes it at once, stays hidden after a reload, and Undo shows it", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const withPremise = (await suggestions(page)).find((c) => c.premise)!;
  const mine = card(page, withPremise.title);
  await expect(mine).toContainText(withPremise.premise!);
  await button(mine, "Hide this description").click();
  await expect(mine).not.toContainText(withPremise.premise!);
  await expect(mine).toContainText("Description hidden");
  await expect.poll(async () => (await suggestions(page)).find((c) => c.id === withPremise.id)!.premise).toBeNull();
  await page.reload();
  await expect(card(page, withPremise.title)).toBeVisible();
  await expect(card(page, withPremise.title)).not.toContainText(withPremise.premise!);
  await expect(card(page, withPremise.title)).not.toContainText("Description hidden");
  // Undo, on a card hidden in this load.
  await page.request.delete(`/api/premises/${withPremise.id}`);
  await page.reload();
  await button(card(page, withPremise.title), "Hide this description").click();
  await button(card(page, withPremise.title), "Undo").click();
  await expect(card(page, withPremise.title)).toContainText(withPremise.premise!);
  await expect.poll(async () => (await suggestions(page)).find((c) => c.id === withPremise.id)!.premise).toBe(withPremise.premise);
});

test("20 cards at first, and 20 more when the end comes near", async ({ page }) => {
  await noMinimumRating();
  const ids = await firstFilms(8);
  await freshOwner(page, Object.fromEntries(ids.map((id) => [id, loved])));
  await noMinimumRating();
  await page.goto("/for-you");
  await expect(cards(page).first()).toBeVisible();
  expect((await suggestions(page)).length).toBeGreaterThan(40);
  await expect(cards(page)).toHaveCount(20);
  await expect(cards(page).nth(19)).toBeVisible();
  await cards(page).nth(19).scrollIntoViewIfNeeded();
  await expect(cards(page)).toHaveCount(40);
  await expectNoSidewaysScroll(page);
});

test("at the very end it says that is all", async ({ page }) => {
  await listOf(page, [made(1), made(2)]);
  await expect(cards(page)).toHaveCount(2);
  await expect(page.getByText("That's all for now")).toBeVisible();
});

test("a very long title and many genres do not scroll sideways, and every tap target is 48px", async ({ page }) => {
  const genres = ["Science Fiction", "Documentary", "Romantic Comedy", "Musical", "Mystery", "Thriller", "Adventure", "Animation", "Western"];
  await listOf(page, [made(1, { title: "Supercalifragilisticexpialidocious".repeat(3) + " and a Title That Goes on Forever", genres, premise: "A woman finds " + "w".repeat(90) + " in the attic." })]);
  await expect(cards(page)).toHaveCount(1);
  await expectNoSidewaysScroll(page);
  const feed = page.locator(".feed");
  expect(await feed.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  for (const b of await cards(page).getByRole("button").all()) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(47.5);
});

test("a card with nothing but a title leaves no hole and no stray comma", async ({ page }) => {
  await listOf(page, [{ id: 5, title: "Bare", year: null, posterPath: null, runtime: null, genres: [], imdbRating: null, premise: null, matches: [] }]);
  const bare = card(page, "Bare");
  await expect(bare).toBeVisible();
  await expect(bare).toContainText("No IMDb rating yet");
  await expect(bare).not.toContainText(",");
  await expect(bare.getByRole("button")).toHaveCount(3);
  await expect(bare.locator("img")).toHaveCount(0);
  await expect(bare.getByText(/Hide this description|Matches/)).toHaveCount(0);
  await expect(bare.locator("p:empty")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test("year and length read like '2014, 2 h 49 min'", async ({ page }) => {
  await listOf(page, [made(1, { year: 2014, runtime: 169 }), made(2, { year: 2000, runtime: 120 }), made(3, { year: null, runtime: 45 })]);
  await expect(card(page, "Made up 1")).toContainText("2014, 2 h 49 min");
  await expect(card(page, "Made up 2")).toContainText("2000, 2 h");
  await expect(card(page, "Made up 3")).toContainText("45 min");
  await expect(card(page, "Made up 1").getByRole("button", { name: "Matches 1 favourite" })).toBeVisible();
});

test("the buttons' names include the film", async ({ page }) => {
  await listOf(page, [made(1)]);
  await expect(page.getByRole("button", { name: "+ Watchlist, Made up 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Seen it, Made up 1", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Not interested, Made up 1", exact: true })).toBeVisible();
});

test.describe("when the server fails", () => {
  test.use({ allowErrors: true });
test("a save that fails puts the card back with Not saved", async ({ page }) => {
  await listOf(page, [made(1)]);
  await page.route("**/api/library/1", (route) => route.abort());
  await button(page, "+ Watchlist").click();
  await expect(page.locator("p[role=alert]")).toHaveText("Not saved. Try again");
  await expect(card(page, "Made up 1")).toBeVisible();
});

test("a list that cannot be loaded says so with Try again", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  let down = true;
  await page.route("**/api/suggestions", (route) => (down && route.request().method() === "GET" ? route.fulfill({ status: 500 }) : route.continue()));
  await page.goto("/for-you");
  await expect(page.getByText("Couldn't load your films")).toBeVisible();
  down = false;
  await button(page, "Try again").click();
  await expect(cards(page).first()).toBeVisible();
});
});

test("pulling down at the top loads again and starts at the top; scrolling and sideways moves do not", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  let loads = 0;
  page.on("request", (r) => r.method() === "GET" && r.url().endsWith("/api/suggestions") && loads++);
  const cdp = await page.context().newCDPSession(page);
  const drag = async (from: [number, number], to: [number, number]) => {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from[0], y: from[1] }] });
    for (let step = 1; step <= 8; step++) {
      const x = from[0] + ((to[0] - from[0]) * step) / 8, y = from[1] + ((to[1] - from[1]) * step) / 8;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  // Sideways, and a short pull: nothing.
  await drag([60, 200], [300, 230]);
  await drag([180, 200], [180, 240]);
  await page.waitForTimeout(300);
  expect(loads).toBe(0);
  // Not at the top: nothing, and the list scrolls.
  await page.locator(".feed").evaluate((el) => el.scrollTo(0, 500));
  await drag([180, 200], [180, 400]);
  await page.waitForTimeout(300);
  expect(loads).toBe(0);
  await page.locator(".feed").evaluate((el) => el.scrollTo(0, 0));
  await drag([180, 200], [180, 400]);
  await expect.poll(() => loads).toBe(1);
  expect(await page.locator(".feed").evaluate((el) => el.scrollTop)).toBe(0);
});

test("leaving the tab and coming back loads again, and does not start a second refresh", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  await forgetSuggestions();
  let refreshes = 0;
  page.on("request", (r) => r.url().includes("/api/suggestions/refresh") && refreshes++);
  const release = await holdRefresh(page);
  await page.goto("/for-you");
  await expect(page.getByText("Finding films for you")).toBeVisible();
  await page.getByRole("link", { name: "Duel", exact: true }).click();
  await expect(page.locator(".sort")).toBeVisible();
  await page.getByRole("link", { name: "For you", exact: true }).click();
  // The refresh is still running when the tab is back: it says so, and no second one starts.
  await expect(page.getByText("Finding films for you")).toBeVisible();
  release();
  await expect(cards(page).first()).toBeVisible();
  expect(refreshes).toBe(1);
});

test("a film that is Liked does not count as a Loved film", async ({ page }) => {
  const ids = await firstFilms(8);
  await freshOwner(page, Object.fromEntries(ids.map((id, at) => [id, at < 4 ? loved : liked])));
  await page.goto("/for-you");
  await expect(page.getByText("You have 4")).toBeVisible();
});
