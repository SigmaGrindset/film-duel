import type { Locator, Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { afterNewFilm, openTab, forgetSuggestions, expect, expectNoSidewaysScroll, firstFilms, freshOwner, liked, loved, lovedFilms, note, noMinimumRating, owner, test, undo } from "./helpers";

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
  id, title: `Made up ${id}`, year: 2001, posterPath: `/p${id}.jpg`, runtime: 100, genres: ["Drama"], imdbId: `tt000000${id}`, imdbRating: 7.4, premise: "A woman moves.", matches: ["Fav"], ...extra,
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

test("+ Watchlist takes the card off the list and says so with Undo, which brings it back, and both are saved", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first, second] = await suggestions(page);
  await button(card(page, first.title), "+ Watchlist").click();
  await expect(card(page, first.title)).toHaveCount(0);
  await expect(note(page)).toContainText(`${first.title} is on your watchlist`);
  await expect(cards(page).first()).toHaveAccessibleName(second.title);
  await expect.poll(() => place(first.id)).toMatchObject({ state: "watchlist" });
  await undo(page).click();
  await expect(cards(page).first()).toHaveAccessibleName(first.title);
  await expect(note(page)).toContainText(`${first.title} is back`);
  await expect(undo(page)).toHaveCount(0);
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
});

test("Seen it asks Meh, Liked, Loved or Skip in place of the buttons, and Cancel brings them back", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  const seen = button(mine, "Seen it");
  await expect(seen).toHaveAttribute("aria-expanded", "false");
  const before = (await mine.boundingBox())!;
  await seen.click();
  for (const name of ["Meh", "Liked", "Loved", "Skip", "Cancel"]) {
    const box = (await mine.getByRole("button", { name, exact: true }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(48);
    expect(box.width, name).toBeGreaterThanOrEqual(44);
  }
  await expect(seen).toHaveCount(0);
  await expect(button(mine, "Not interested")).toHaveCount(0);
  // Nothing moved for the question.
  expect(await mine.boundingBox()).toEqual(before);
  await afterNewFilm(page);
  await button(mine, "Cancel").click();
  await expect(seen).toBeVisible();
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toHaveCount(0);
  await afterNewFilm(page);
  await seen.click();
  await afterNewFilm(page);
  await mine.getByRole("button", { name: "Loved", exact: true }).click();
  await expect(note(page)).toContainText(`You loved ${first.title}`);
  await expect.poll(() => place(first.id)).toMatchObject({ state: "sorted", tap: "loved", skipped: false });
  await undo(page).click();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
  // It is back with its own buttons, not with the question.
  await expect(seen).toBeVisible();
  await expect(mine.getByRole("button", { name: "Loved", exact: true })).toHaveCount(0);
});

test("Seen it, Skip saves it unsorted and skipped", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  const mine = card(page, first.title);
  await button(mine, "Seen it").click();
  await afterNewFilm(page);
  await mine.getByRole("button", { name: "Skip", exact: true }).click();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "unsorted", tap: null, skipped: true });
});

test("Not interested hides the film and can be undone", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const [first] = await suggestions(page);
  await button(card(page, first.title), "Not interested").click();
  await expect(card(page, first.title)).toHaveCount(0);
  await expect.poll(() => place(first.id)).toMatchObject({ state: "hidden" });
  await undo(page).click();
  await expect(card(page, first.title)).toBeVisible();
  await expect.poll(() => place(first.id)).toMatchObject({ state: "none" });
});

test.describe("one film after another", () => {
  const long = "A woman moves to a town where nobody knows her, and finds a letter that was never sent. ".repeat(4);
  /** Films with everything, with nothing, with a long title and with a long description. */
  const mixed = [
    made(1), made(2, { title: "The Extraordinarily Long and Winding Title of a Film That Goes On and On", premise: long }),
    { id: 3, title: "Bare", year: null, posterPath: null, runtime: null, genres: [], imdbId: null, imdbRating: null, premise: null, matches: [] },
    made(4, { premise: null }), made(5, { matches: [] }), ...Array.from({ length: 10 }, (_, n) => made(n + 6)),
  ];
  const top = async (page: Page, name: string) => (await button(cards(page).first(), name).boundingBox())!.y;
  /** The list above, with every save accepted. */
  async function mixedList(page: Page) {
    await listOf(page, mixed);
    await page.route("**/api/library/*", (route) => route.fulfill({ status: 204 }));
    await expect(cards(page)).toHaveCount(mixed.length);
  }

  test("the buttons of the next film are where the pressed ones were, whatever the answer and whatever the film", async ({ page }) => {
    await mixedList(page);
    const heights = await cards(page).evaluateAll((all) => all.map((c) => c.getBoundingClientRect().height));
    expect(new Set(heights.map(Math.round)).size).toBe(1);
    const y = await top(page, "Not interested");
    for (const name of ["Not interested", "+ Watchlist", "Not interested", "Seen it", "+ Watchlist"]) {
      const title = (await cards(page).first().getByRole("heading").textContent())!;
      await button(cards(page).first(), name).click();
      if (name === "Seen it") {
        await afterNewFilm(page);
        expect((await button(cards(page).first(), "Liked").boundingBox())!.y).toBeCloseTo(y, 0);
        await button(cards(page).first(), "Liked").click();
      }
      await expect(card(page, title)).toHaveCount(0);
      await expect(note(page)).toBeVisible();
      expect(await top(page, "Not interested"), `after ${name}, ${title}`).toBeCloseTo(y, 0);
      await afterNewFilm(page);
    }
    // The message covers no film.
    const bar = (await note(page).boundingBox())!;
    expect(bar.y + bar.height).toBeLessThanOrEqual((await cards(page).first().boundingBox())!.y);
  });

  test("also from the middle of the list, and from a film that was opened with More", async ({ page }) => {
    await mixedList(page);
    const opened = cards(page).nth(1);
    await button(opened, "More").click();
    await button(opened, "Matches").click();
    await button(opened, "Not interested").scrollIntoViewIfNeeded();
    const y = (await button(opened, "Not interested").boundingBox())!.y;
    await button(opened, "Not interested").click();
    await expect(cards(page).nth(1)).toHaveAccessibleName("Bare");
    expect((await button(card(page, "Bare"), "Not interested").boundingBox())!.y).toBeCloseTo(y, 0);
  });

  test("also from the first film, opened with More, and the list closes up when it is scrolled", async ({ page }) => {
    await mixedList(page);
    await button(cards(page).first(), "Not interested").click();
    await afterNewFilm(page);
    const opened = cards(page).first();
    await button(opened, "More").click();
    const y = (await button(opened, "+ Watchlist").boundingBox())!.y;
    await button(opened, "+ Watchlist").click();
    await expect(cards(page).first()).toHaveAccessibleName("Bare");
    expect(await top(page, "+ Watchlist")).toBeCloseTo(y, 0);
    const feed = page.locator(".feed");
    await feed.evaluate((el) => el.scrollTo(0, 600));
    await page.waitForTimeout(400);
    await feed.evaluate((el) => el.scrollTo(0, 0));
    await expect.poll(async () => (await cards(page).first().boundingBox())!.y - (await feed.boundingBox())!.y).toBeCloseTo(0, 0);
  });

  test("a double tap on Undo brings back one film", async ({ page }) => {
    await mixedList(page);
    for (let n = 0; n < 2; n++) {
      await button(cards(page).first(), "Not interested").click();
      await afterNewFilm(page);
    }
    await undo(page).dblclick({ delay: 10 });
    await page.waitForTimeout(300);
    await expect(cards(page)).toHaveCount(mixed.length - 1);
    await expect(undo(page)).toHaveText("Undo another");
  });

  test("a double tap answers for one film", async ({ page }) => {
    await mixedList(page);
    const box = (await button(cards(page).first(), "Not interested").boundingBox())!;
    // Clicked from inside the page: on a busy computer two clicks sent from here can be much further apart.
    await page.evaluate(async ([x, y]) => {
      const click = () => document.elementFromPoint(x, y)!.closest("button")!.click();
      click();
      await new Promise((done) => setTimeout(done, 50));
      click();
    }, [box.x + box.width / 2, box.y + box.height / 2]);
    await page.waitForTimeout(300);
    await expect(cards(page)).toHaveCount(mixed.length - 1);
  });

  test("Undo goes on to the film before it, and each comes back in its own place", async ({ page }) => {
    await mixedList(page);
    for (let n = 0; n < 2; n++) {
      await button(cards(page).first(), "Not interested").click();
      await afterNewFilm(page);
    }
    await expect(cards(page).first()).toHaveAccessibleName("Bare");
    await expect(undo(page)).toHaveText("Undo");
    await undo(page).click();
    await expect(cards(page).first()).toHaveAccessibleName(mixed[1].title);
    await expect(undo(page)).toHaveText("Undo another");
    await afterNewFilm(page);
    await undo(page).click();
    await expect(cards(page).first()).toHaveAccessibleName("Made up 1");
    await expect(undo(page)).toHaveCount(0);
  });

  test("the message goes away by itself", async ({ page }) => {
    await mixedList(page);
    await button(cards(page).first(), "Not interested").click();
    await expect(note(page)).toBeVisible();
    await expect(note(page)).toHaveCount(0, { timeout: 10_000 });
  });

  test.describe("with a mouse and a keyboard", () => {
    test.use({ viewport: { width: 1440, height: 789 }, isMobile: false, hasTouch: false });

    test("several films fit, the page keeps to its width, and the buttons are in view and stay in place", async ({ page }) => {
      await mixedList(page);
      for (let at = 0; at < 3; at++) {
        const box = (await button(cards(page).nth(at), "+ Watchlist").boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(789);
        expect((await cards(page).nth(at).boundingBox())!.width).toBeLessThanOrEqual(720);
      }
      const y = await top(page, "+ Watchlist");
      for (const name of ["+ Watchlist", "Not interested"]) {
        await button(cards(page).first(), name).click();
        await expect(note(page)).toBeVisible();
        expect(await top(page, "+ Watchlist")).toBeCloseTo(y, 0);
        await afterNewFilm(page);
      }
      // Here the message is beside the title and covers nothing.
      const title = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
      expect((await note(page).boundingBox())!.x).toBeGreaterThan(title.x + title.width);
      // So it stays, and Undo with it.
      await page.waitForTimeout(8500);
      await undo(page).click();
      await expect(cards(page)).toHaveCount(mixed.length - 1);
    });

    test("from the keyboard the next film's same button has the focus, and Escape closes the question", async ({ page }) => {
      await mixedList(page);
      await button(cards(page).first(), "Seen it").focus();
      await page.keyboard.press("Enter");
      await expect(cards(page).first().getByRole("button", { name: "Meh", exact: true })).toBeFocused();
      await afterNewFilm(page);
      await page.keyboard.press("Escape");
      await expect(button(cards(page).first(), "Seen it")).toBeFocused();
      await page.keyboard.press("Tab");
      await afterNewFilm(page);
      await page.keyboard.press("Enter");
      await expect(cards(page)).toHaveCount(mixed.length - 1);
      await expect(button(cards(page).first(), "Not interested")).toBeFocused();
      // After an answer to the question: the button that asks it for the next film.
      await afterNewFilm(page);
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Enter");
      await afterNewFilm(page);
      await page.keyboard.press("Enter");
      await expect(cards(page)).toHaveCount(mixed.length - 2);
      await expect(button(cards(page).first(), "Seen it")).toBeFocused();
    });

    test("the button at the top loads the list again", async ({ page }) => {
      await mixedList(page);
      const read = page.waitForRequest((r) => r.method() === "GET" && r.url().endsWith("/api/suggestions"));
      await button(page, "Update the list").click();
      await read;
      await expect(cards(page)).toHaveCount(mixed.length);
    });
  });
});

test("the IMDb rating opens the film's page on IMDb in a new tab, and a film IMDb doesn't know has no link", async ({ page, context }) => {
  await listOf(page, [made(1), made(2, { imdbRating: null }), made(3, { imdbId: null, imdbRating: null })]);
  const link = card(page, "Made up 1").getByRole("link");
  await expect(link).toHaveText("7.4 IMDb");
  await expect(link).toHaveAccessibleName("7.4 IMDb, Made up 1");
  await expect(link).toHaveAttribute("href", "https://www.imdb.com/title/tt0000001/");
  await expect(link).toHaveAttribute("rel", "noreferrer");
  await expect(card(page, "Made up 2").getByRole("link")).toHaveText("No IMDb rating yet");
  await expect(card(page, "Made up 3").getByRole("link")).toHaveCount(0);
  await expect(card(page, "Made up 3")).toContainText("No IMDb rating yet");
  await context.route("https://www.imdb.com/**", (route) => route.fulfill({ body: "IMDb" }));
  const opened = context.waitForEvent("page");
  await link.click();
  await expect(await opened).toHaveURL("https://www.imdb.com/title/tt0000001/");
  await expect(card(page, "Made up 1")).toBeVisible();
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
  await expect(note(page)).toHaveCount(0);
});

test("More has Hide this description, which removes it at once, stays hidden after a reload, and Undo shows it", async ({ page }) => {
  await lovedFilms(page);
  await expect(cards(page).first()).toBeVisible();
  const withPremise = (await suggestions(page)).find((c) => c.premise)!;
  const mine = card(page, withPremise.title);
  await expect(mine).toContainText(withPremise.premise!);
  await expect(button(mine, "Hide this description")).toHaveCount(0);
  await button(mine, "More").click();
  await expect(button(mine, "Less")).toHaveAttribute("aria-expanded", "true");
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
  await button(card(page, withPremise.title), "More").click();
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
  await listOf(page, [{ id: 5, title: "Bare", year: null, posterPath: null, runtime: null, genres: [], imdbId: null, imdbRating: null, premise: null, matches: [] }]);
  const bare = card(page, "Bare");
  await expect(bare).toBeVisible();
  await expect(bare).toContainText("No IMDb rating yet");
  await expect(bare).not.toContainText(",");
  await expect(bare.getByRole("button")).toHaveCount(3);
  await expect(bare.locator("img")).toHaveCount(0);
  await expect(bare).toContainText("No description");
  await expect(bare.getByText(/Hide this description|Matches|More/)).toHaveCount(0);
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

test("an Undo that cannot be saved says so, and the film is off the list again", async ({ page }) => {
  await listOf(page, [made(1), made(2)]);
  let down = false;
  await page.route("**/api/library/*", (route) => (down ? route.abort() : route.fulfill({ status: 204 })));
  await button(card(page, "Made up 1"), "Not interested").click();
  await afterNewFilm(page);
  down = true;
  await undo(page).click();
  await expect(note(page)).toContainText("Couldn't undo that.");
  await expect(card(page, "Made up 1")).toHaveCount(0);
  down = false;
  await afterNewFilm(page);
  await undo(page).click();
  await expect(note(page)).toContainText("Made up 1 is back");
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
  await openTab(page, "Duel");
  await expect(page.locator(".sort")).toBeVisible();
  await openTab(page, "For you");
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
