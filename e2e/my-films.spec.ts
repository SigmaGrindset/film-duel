import type { Locator, Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { saveDuel } from "@/server/duels";
import { setPlace, type Place } from "@/server/library";
import { afterNewFilm, openTab, duelingStarted, expect, expectNoSidewaysScroll, firstFilms, freshOwner, note, owner, test, undo } from "./helpers";

type Tap = "meh" | "liked" | "loved";
const sorted = (tap: Tap): Place => ({ state: "sorted", tap, skipped: false });
const word = { meh: "Meh", liked: "Liked", loved: "Loved" } as const;
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const button = (where: Page | Locator, name: string) => where.getByRole("button", { name, exact: true });
/** The rows, each a button over its whole line. */
const rows = (page: Page) => page.locator("button.rank-row");
/** What the rows look like: the button itself has nothing in it. */
const lines = (page: Page) => page.locator(".rank-line");
const lineOf = (page: Page, title: string) => lines(page).filter({ has: rowOf(page, title) });
/** The ranking's row of a film, by its title (the name is "number. title, answer"). */
const rowOf = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^\\d+\\. ${escaped(title)}, (Meh|Liked|Loved)$`) });
/** A row of the Unsorted part, by its title. */
const unsortedRow = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^${escaped(title)}(, \\d{4})?$`) });
const part = (page: Page, name: "Ranking" | "Taste" | "Unsorted") => button(page, name);
const feed = (page: Page) => page.locator(".feed");
const field = (page: Page) => page.getByRole("searchbox", { name: "Film title" });

/** The titles in the ranking, in order, with their numbers. */
async function order(page: Page): Promise<{ number: number; title: string; answer: string }[]> {
  const names = await rows(page).evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")!));
  return names.map((name) => {
    const [, number, title, answer] = name.match(/^(\d+)\. (.*), (Meh|Liked|Loved)$/)!;
    return { number: Number(number), title, answer };
  });
}
const titles = async (page: Page) => (await order(page)).map((r) => r.title);
const libraryRow = async (id: number) =>
  (await getPool().query("select state, tap, skipped from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0];
const duelCount = async () => Number((await getPool().query("select count(*) from duels where owner_email = $1", [owner()])).rows[0].count);
const sortedCount = async () =>
  Number((await getPool().query("select count(*) from library where owner_email = $1 and state = 'sorted'", [owner()])).rows[0].count);

/** The owner has "Film n" sorted with the given answers (n = 1, 2, ...), the others unsorted, and My films is open. */
async function ranked(page: Page, taps: Tap[]) {
  await freshOwner(page, Object.fromEntries(taps.map((tap, at) => [at + 1, sorted(tap)])));
  await page.goto("/my-films");
  await expect(rows(page)).toHaveCount(taps.length);
}

test("the ranking is one compact row per film in order, with its answer in words, and only My films is a heading", async ({ page }) => {
  await ranked(page, ["meh", "loved", "liked", "loved", "meh", "liked", "loved", "meh", "liked", "loved"]);
  expect(await order(page)).toEqual([
    { number: 1, title: "Film 2", answer: "Loved" },
    { number: 2, title: "Film 4", answer: "Loved" },
    { number: 3, title: "Film 7", answer: "Loved" },
    { number: 4, title: "Film 10", answer: "Loved" },
    { number: 5, title: "Film 3", answer: "Liked" },
    { number: 6, title: "Film 6", answer: "Liked" },
    { number: 7, title: "Film 9", answer: "Liked" },
    { number: 8, title: "Film 1", answer: "Meh" },
    { number: 9, title: "Film 5", answer: "Meh" },
    { number: 10, title: "Film 8", answer: "Meh" },
  ]);
  const first = lineOf(page, "Film 2");
  await expect(first.getByText("Loved", { exact: true })).toBeVisible();
  await expect(first.locator("img.poster")).toHaveAttribute("loading", "lazy");
  await expect(page.getByRole("heading")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("My films");
  await expect(part(page, "Ranking")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("link", { name: "Add a film" })).toBeVisible();
  await expectNoSidewaysScroll(page);
  // Light rows: about 8 fit under the title and the switch of a 740px screen.
  const box = (await feed(page).boundingBox())!;
  let inView = 0;
  for (const row of await rows(page).all()) {
    const b = (await row.boundingBox())!;
    expect(b.height).toBeGreaterThanOrEqual(48);
    if (b.y + b.height <= box.y + box.height) inView++;
  }
  expect(inView).toBeGreaterThanOrEqual(8);
});

test("the IMDb rating in a row opens IMDb and not the row, and Unsorted has the link without the rating", async ({ page, context }) => {
  await freshOwner(page, { 1: sorted("loved"), 2: { state: "unsorted", tap: null, skipped: true } });
  const known = await getPool().query("select id, imdb_id, imdb_rating from films where id in (1, 2)");
  await getPool().query("update films set imdb_id = case id when 1 then 'tt9999991' else 'tt9999992' end, imdb_rating = 8.1 where id in (1, 2)");
  try {
    await page.goto("/my-films");
    await context.route("https://www.imdb.com/**", (route) => route.fulfill({ body: "IMDb" }));
    const link = lineOf(page, "Film 1").getByRole("link");
    await expect(link).toHaveText("8.1 IMDb");
    const opened = context.waitForEvent("page");
    await link.click();
    await expect(await opened).toHaveURL("https://www.imdb.com/title/tt9999991/");
    await expect(rowOf(page, "Film 1")).toHaveAttribute("aria-expanded", "false");
    await part(page, "Unsorted").click();
    const other = lines(page).filter({ has: unsortedRow(page, "Film 2") });
    await expect(other.getByRole("link")).toHaveAttribute("href", "https://www.imdb.com/title/tt9999992/");
    await expect(other).not.toContainText("8.1");
  } finally {
    for (const film of known.rows) await getPool().query("update films set imdb_id = $2, imdb_rating = $3 where id = $1", [film.id, film.imdb_id, film.imdb_rating]);
  }
});

test("a row opens Meh, Liked and Loved with the answer marked, one row at a time, and closes again", async ({ page }) => {
  await ranked(page, ["loved", "liked", "meh"]);
  const first = rowOf(page, "Film 1");
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await first.click();
  await expect(first).toHaveAttribute("aria-expanded", "true");
  const picker = page.getByRole("group", { name: "How was Film 1?" });
  await expect(button(picker, "Loved")).toHaveAttribute("aria-pressed", "true");
  await expect(button(picker, "Liked")).toHaveAttribute("aria-pressed", "false");
  await expect(button(picker, "Meh")).toHaveAttribute("aria-pressed", "false");
  await expect(button(picker, "Skip")).toHaveCount(0);
  for (const name of ["Meh", "Liked", "Loved", "Don't rank it", "I haven't seen it"]) {
    await expect(button(picker, name)).toBeVisible();
    expect((await button(picker, name).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  await rowOf(page, "Film 2").click();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(rowOf(page, "Film 2")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("group", { name: "How was Film 1?" })).toHaveCount(0);
  await rowOf(page, "Film 2").click();
  await expect(page.getByRole("group", { name: /How was/ })).toHaveCount(0);
});

test("a double tap on an answer does nothing to the row that moves under the finger", async ({ page, context }) => {
  await freshOwner(page);
  await page.goto("/my-films");
  await part(page, "Unsorted").click();
  let opened = 0;
  context.on("page", () => opened++);
  await rows(page).first().click();
  const answers = page.getByRole("group", { name: /How was/ });
  await expect(page.getByText("210 films left")).toBeVisible();
  const box = (await button(answers, "Loved").boundingBox())!;
  await page.evaluate(async ([x, y]) => {
    const click = () => (document.elementFromPoint(x, y)!.closest("button, a") as HTMLElement).click();
    click();
    await new Promise((done) => setTimeout(done, 50));
    click();
  }, [box.x + box.width - 12, box.y + box.height / 2]);
  await expect(page.getByText("209 films left")).toBeVisible();
  await page.waitForTimeout(300);
  await expect(answers).toHaveCount(0);
  expect(opened).toBe(0);
});

test("a double tap on the answer a film already has only closes the row", async ({ page, context }) => {
  await ranked(page, ["loved", "loved", "liked", "meh"]);
  let opened = 0;
  context.on("page", () => opened++);
  await rowOf(page, "Film 1").click();
  const box = (await button(page.getByRole("group", { name: "How was Film 1?" }), "Loved").boundingBox())!;
  await page.evaluate(async ([x, y]) => {
    const click = () => (document.elementFromPoint(x, y)!.closest("button, a") as HTMLElement).click();
    click();
    await new Promise((done) => setTimeout(done, 50));
    click();
  }, [box.x + box.width - 12, box.y + box.height / 2]);
  await page.waitForTimeout(300);
  await expect(page.getByRole("group", { name: /How was/ })).toHaveCount(0);
  expect(opened).toBe(0);
});

test("tapping the current answer only closes the row, and nothing is saved", async ({ page }) => {
  await ranked(page, ["loved", "liked"]);
  const saves: string[] = [];
  page.on("request", (r) => r.method() === "PUT" && saves.push(r.url()));
  await rowOf(page, "Film 1").click();
  await button(page.getByRole("group", { name: "How was Film 1?" }), "Loved").click();
  await expect(rowOf(page, "Film 1")).toHaveAttribute("aria-expanded", "false");
  await page.waitForTimeout(300);
  expect(saves).toEqual([]);
});

test("changing Loved to Meh shows the new mark at once, then the film moves down, and it is Meh in the database", async ({ page }) => {
  await ranked(page, ["loved", "loved", "liked", "meh"]);
  expect(await titles(page)).toEqual(["Film 1", "Film 2", "Film 3", "Film 4"]);
  await rowOf(page, "Film 1").click();
  await button(page.getByRole("group", { name: "How was Film 1?" }), "Meh").click();
  await expect(rowOf(page, "Film 1")).toHaveAttribute("aria-expanded", "false");
  await expect(lineOf(page, "Film 1").getByText("Meh", { exact: true })).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(["Film 2", "Film 3", "Film 1", "Film 4"]);
  expect((await order(page)).map((r) => r.number)).toEqual([1, 2, 3, 4]);
  expect(await libraryRow(1)).toMatchObject({ state: "sorted", tap: "meh" });
});

test("a read that lands while another row is open moves nothing, and the film is in its new place when the row closes", async ({ page }) => {
  await ranked(page, ["loved", "loved", "liked", "meh"]);
  // The read after the save waits here until the test lets it go.
  let gated = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/my-films", async (route) => {
    if (gated && route.request().method() === "GET") await gate;
    await route.continue();
  });
  gated = true;
  await rowOf(page, "Film 1").click();
  await button(page.getByRole("group", { name: "How was Film 1?" }), "Meh").click();
  await afterNewFilm(page);
  await rowOf(page, "Film 3").click();
  const picker = page.getByRole("group", { name: "How was Film 3?" });
  await expect(picker).toBeVisible();
  const rowBox = (await rowOf(page, "Film 3").boundingBox())!;
  const pickerBox = (await picker.boundingBox())!;
  // The order of the rows is recorded for as long as the row is open.
  await page.evaluate(() => {
    const names = () => [...document.querySelectorAll("button.rank-row")].map((b) => b.getAttribute("aria-label")).join("|");
    const seen = new Set([names()]);
    (window as unknown as { seen: Set<string> }).seen = seen;
    new MutationObserver(() => seen.add(names())).observe(document.querySelector(".feed")!, { childList: true, subtree: true });
  });
  const read = page.waitForResponse((r) => r.request().method() === "GET" && r.url().endsWith("/api/my-films"));
  release();
  await (await read).finished();
  // One turn of the page, so the store has the result.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await titles(page)).toEqual(["Film 1", "Film 2", "Film 3", "Film 4"]);
  expect(await page.evaluate(() => (window as unknown as { seen: Set<string> }).seen.size)).toBe(1);
  expect(await rowOf(page, "Film 3").boundingBox()).toEqual(rowBox);
  expect(await picker.boundingBox()).toEqual(pickerBox);
  await rowOf(page, "Film 3").click();
  await expect.poll(() => titles(page)).toEqual(["Film 2", "Film 3", "Film 1", "Film 4"]);
  expect((await order(page)).map((r) => r.answer)).toEqual(["Loved", "Liked", "Meh", "Meh"]);
});

test.describe("when a save fails", () => {
  test.use({ allowErrors: true });
  test("the answer goes back with 'Not saved. Try again'", async ({ page }) => {
    await ranked(page, ["loved", "liked"]);
    await page.route("**/api/library/*", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500 }) : route.continue()));
    await rowOf(page, "Film 1").click();
    await button(page.getByRole("group", { name: "How was Film 1?" }), "Meh").click();
    await expect(page.getByRole("alert").filter({ hasText: "Not saved. Try again" })).toBeVisible();
    await expect(lineOf(page, "Film 1").getByText("Loved", { exact: true })).toBeVisible();
    expect(await libraryRow(1)).toMatchObject({ tap: "loved" });
  });
});

test("Don't rank it: a message with Undo, the film is out of the numbers and of For you, and Undo brings it back", async ({ page }) => {
  await ranked(page, ["loved", "loved", "liked"]);
  await rowOf(page, "Film 1").click();
  await button(page, "Don't rank it").click();
  await expect(note(page)).toContainText("Film 1 isn't ranked any more. You can restore it in Settings");
  await expect(undo(page)).toBeVisible();
  // The numbers count only films still ranked.
  expect((await order(page)).map((r) => `${r.number} ${r.title}`)).toEqual(["1 Film 2", "2 Film 3"]);
  await expect.poll(() => libraryRow(1)).toMatchObject({ state: "unranked", tap: "loved" });
  const suggestions = await page.request.get("/api/suggestions");
  expect(JSON.stringify(await suggestions.json())).not.toContain('"id":1,');
  await undo(page).click();
  await expect.poll(() => libraryRow(1)).toMatchObject({ state: "sorted", tap: "loved" });
  await expect(rowOf(page, "Film 1")).toBeVisible();
  expect((await order(page)).map((r) => r.number)).toEqual([1, 2, 3]);
});

test("on a phone the message leaves the way to Settings free, and says all of it with a long title", async ({ page }) => {
  await freshOwner(page);
  const film = { id: 1, title: "The Lord of the Rings: The Return of the King", year: 2003, posterPath: null, tap: "loved", imdbId: null, imdbRating: null };
  await page.route("**/api/my-films", (route) => route.fulfill({ json: { ranking: [film], unsorted: [], taste: [] } }));
  await page.route("**/api/library/*", (route) => route.fulfill({ status: 204 }));
  await page.goto("/my-films");
  await rows(page).first().click();
  await button(page, "Don't rank it").click();
  const text = note(page).locator("p");
  await expect(text).toHaveText(`${film.title} isn't ranked any more. You can restore it in Settings`);
  // A pixel or two is the letters reaching past their line, a cut line would be 15.
  expect(await text.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(3);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("a film taken out with Don't rank it is not in the ranking when the screen is opened again", async ({ page }) => {
  await ranked(page, ["loved", "liked"]);
  await rowOf(page, "Film 1").click();
  await button(page, "Don't rank it").click();
  await expect.poll(() => libraryRow(1)).toMatchObject({ state: "unranked" });
  await openTab(page, "For you");
  await openTab(page, "My films");
  await expect(rows(page)).toHaveCount(1);
  await expect(rowOf(page, "Film 1")).toHaveCount(0);
});

test("I haven't seen it asks first, Cancel leaves everything, and then it deletes the film's duels and has no Undo", async ({ page }) => {
  await ranked(page, ["loved", "loved", "liked"]);
  await saveDuel(owner(), { id: crypto.randomUUID(), a: 1, b: 2, winner: "a" });
  await saveDuel(owner(), { id: crypto.randomUUID(), a: 2, b: 3, winner: "b" });
  expect(await duelCount()).toBe(2);
  await rowOf(page, "Film 1").click();
  await button(page, "I haven't seen it").click();
  await expect(page.getByText("This takes Film 1 out of your films and deletes its duels.")).toBeVisible();
  expect(await libraryRow(1)).toMatchObject({ state: "sorted" });
  expect(await duelCount()).toBe(2);
  await button(page, "Cancel").click();
  await expect(page.getByText("This takes Film 1 out")).toHaveCount(0);
  expect(await libraryRow(1)).toMatchObject({ state: "sorted" });
  await button(page, "I haven't seen it").click();
  await button(page.getByRole("group", { name: "Take out Film 1" }), "I haven't seen it").click();
  await expect(note(page)).toContainText("Film 1 is out of your films");
  await expect(page.getByRole("button", { name: /^Undo/ })).toHaveCount(0);
  await expect.poll(() => libraryRow(1)).toMatchObject({ state: "none" });
  // Its duels are gone, the other duel stays.
  expect(await duelCount()).toBe(1);
});

test("Unsorted: how many are left, an answer takes the row away with Undo, and the film is in the ranking", async ({ page }) => {
  await freshOwner(page, { 1: sorted("liked"), 2: { state: "unsorted", tap: null, skipped: true } });
  await page.goto("/my-films");
  await part(page, "Unsorted").click();
  await expect(part(page, "Unsorted")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("211 films left")).toBeVisible();
  // Skipped films come first.
  await expect(rows(page).first()).toHaveAccessibleName(/^Film 2/);
  await unsortedRow(page, "Film 2").click();
  const picker = page.getByRole("group", { name: "How was Film 2?" });
  await expect(button(picker, "Skip")).toHaveCount(0);
  await expect(button(picker, "I haven't seen it")).toBeVisible();
  await button(picker, "Loved").click();
  await expect(note(page)).toContainText("You loved Film 2");
  await expect(unsortedRow(page, "Film 2")).toHaveCount(0);
  await expect(page.getByText("210 films left")).toBeVisible();
  await expect.poll(() => libraryRow(2)).toMatchObject({ state: "sorted", tap: "loved" });
  // The message stays from one part to the other, and the ranking has the film.
  await part(page, "Ranking").click();
  await expect(rowOf(page, "Film 2")).toBeVisible();
  expect((await order(page))[0]).toMatchObject({ title: "Film 2", answer: "Loved" });
  await part(page, "Unsorted").click();
  await expect(note(page)).toContainText("You loved Film 2");
  await undo(page).click();
  await expect.poll(() => libraryRow(2)).toMatchObject({ state: "unsorted", skipped: true });
  await expect(unsortedRow(page, "Film 2")).toBeVisible();
  await part(page, "Ranking").click();
  await expect(rowOf(page, "Film 2")).toHaveCount(0);
});

test("Unsorted: I haven't seen it needs no question and can be undone", async ({ page }) => {
  await freshOwner(page, { 2: { state: "unsorted", tap: null, skipped: true } });
  await page.goto("/my-films");
  await part(page, "Unsorted").click();
  await unsortedRow(page, "Film 2").click();
  await button(page, "I haven't seen it").click();
  await expect(note(page)).toContainText("Film 2 is out of your films");
  await expect.poll(() => libraryRow(2)).toMatchObject({ state: "none" });
  await undo(page).click();
  await expect.poll(() => libraryRow(2)).toMatchObject({ state: "unsorted", skipped: true });
});

test("nothing sorted yet says so with a way to the Duel tab, and Taste has its own sentence", async ({ page }) => {
  await freshOwner(page);
  await page.goto("/my-films");
  await expect(page.getByText("No films sorted yet")).toBeVisible();
  await part(page, "Taste").click();
  await expect(page.getByText("Nothing stands out yet. Sort and duel more films, and this page will say what you rank highest.")).toBeVisible();
  await part(page, "Ranking").click();
  await page.getByRole("link", { name: "Sort films in Duel" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText("0/210")).toBeVisible();
});

test("Taste lists the server's sentences as they come", async ({ page }) => {
  await freshOwner(page);
  const lines = ["One", "Two", "Three", "Four", "Five"].map((n) => `You rank ${n}'s films well above your average (${n.length} films)`);
  await page.route("**/api/my-films", (route) => route.fulfill({ json: { ranking: [], unsorted: [], taste: lines } }));
  await page.goto("/my-films");
  await part(page, "Taste").click();
  await expect(page.locator(".taste li")).toHaveText(lines);
  await expectNoSidewaysScroll(page);
});

test("every film sorted says so, with no Continue sorting", async ({ page }) => {
  await freshOwner(page);
  await getPool().query("update library set state = 'sorted', tap = 'liked' where owner_email = $1", [owner()]);
  await page.goto("/my-films");
  await part(page, "Unsorted").click();
  await expect(page.getByText("Every film is sorted")).toBeVisible();
  await expect(button(page, "Continue sorting")).toHaveCount(0);
});

test("only skipped films left: the count shows, and there is no Continue sorting", async ({ page }) => {
  await freshOwner(page);
  await getPool().query("update library set state = 'sorted', tap = 'liked' where owner_email = $1", [owner()]);
  await setPlace(owner(), 1, { state: "unsorted", tap: null, skipped: true });
  await page.goto("/my-films");
  await part(page, "Unsorted").click();
  await expect(page.getByText("1 film left")).toBeVisible();
  await expect(button(page, "Continue sorting")).toHaveCount(0);
});

test.describe("Continue sorting", () => {
  test("while dueling it turns dueling off and opens the quick sort without the duel showing first", async ({ page }) => {
    await page.addInitScript(() => {
      // A heading "Duel" appearing at any moment is the duel flashing.
      new MutationObserver(() => {
        if ([...document.querySelectorAll("h1")].some((h) => h.textContent === "Duel" && h.checkVisibility())) (window as unknown as { sawDuel: boolean }).sawDuel = true;
      }).observe(document, { childList: true, subtree: true });
    });
    await duelingStarted(page, 12);
    await openTab(page, "My films");
    await part(page, "Unsorted").click();
    await expect(page.getByText("198 films left")).toBeVisible();
    await page.evaluate(() => ((window as unknown as { sawDuel: boolean }).sawDuel = false));
    await button(page, "Continue sorting").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText("12/210")).toBeVisible();
    await expect(button(page, "Meh")).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { sawDuel: boolean }).sawDuel)).toBe(false);
    const { rows: settings } = await getPool().query("select dueling from settings where owner_email = $1", [owner()]);
    expect(settings[0].dueling).toBe(false);
  });

  test.describe("when the save fails", () => {
    test.use({ allowErrors: true });
    test("it stays on My films with 'Not saved. Try again', and a new try works", async ({ page }) => {
      await duelingStarted(page, 12);
      await openTab(page, "My films");
      await part(page, "Unsorted").click();
      await page.route("**/api/sort", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500 }) : route.continue()));
      await button(page, "Continue sorting").click();
      await expect(page.getByRole("alert").filter({ hasText: "Not saved. Try again" })).toBeVisible();
      await expect(page).toHaveURL(/\/my-films$/);
      await page.unroute("**/api/sort");
      await button(page, "Continue sorting").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByText("12/210")).toBeVisible();
    });
  });
});

test("the duel screen holds no pair with a film that was taken out of the ranking", async ({ page }) => {
  await duelingStarted(page, 12);
  const halves = page.locator("button.half");
  await expect(halves).toHaveCount(2);
  const [left] = await halves.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")!.replace(/, \d{4}$/, "")));
  await openTab(page, "My films");
  await rowOf(page, left).click();
  await button(page, "Don't rank it").click();
  await expect(page.getByText(/isn't ranked any more/)).toBeVisible();
  const { rows: found } = await getPool().query("select film_id as id from library l join films f on f.id = l.film_id where l.owner_email = $1 and f.title = $2", [owner(), left]);
  await expect.poll(() => libraryRow(found[0].id)).toMatchObject({ state: "unranked" });
  await openTab(page, "Duel");
  // The page kept behind My films still has the old pair until it shows.
  await expect(halves.first()).toBeVisible();
  const names = () => halves.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")!).join("|"));
  await expect.poll(names).not.toContain(left);
  await expect(halves).toHaveCount(2);
  // What is on screen is accepted by the server.
  const before = await duelCount();
  await halves.first().click();
  await expect.poll(duelCount).toBe(before + 1);
});

test("the quick sort's Undo does not bring back a film that My films took out", async ({ page }) => {
  await freshOwner(page);
  const heading = page.getByRole("heading", { level: 1 });
  const title = await heading.innerText();
  await button(page, "Loved").click();
  await expect(page.getByText("1/210")).toBeVisible();
  await expect.poll(sortedCount).toBe(1);
  await openTab(page, "My films");
  await rowOf(page, title).click();
  await button(page, "I haven't seen it").click();
  await button(page.getByRole("group", { name: `Take out ${title}` }), "I haven't seen it").click();
  await expect(page.getByText(`${title} is out of your films`)).toBeVisible();
  await expect.poll(sortedCount).toBe(0);
  await openTab(page, "Duel");
  await expect(page.getByText("0/209")).toBeVisible();
  await expect(heading).not.toHaveText(title);
  await expect(button(page, "Undo")).toBeDisabled();
});

test("the page stays where it is when a film moves above, below or in view, with 64 films", async ({ page }) => {
  await ranked(page, Array.from({ length: 64 }, () => "liked" as Tap));
  const list = feed(page);
  expect(await list.evaluate((el) => getComputedStyle(el).overflowAnchor)).toBe("none");
  const scroll = () => list.evaluate((el) => el.scrollTop);
  await list.evaluate((el) => (el.scrollTop = 1700));
  const inView = async (skip: number) => {
    const box = (await list.boundingBox())!;
    const seen: Locator[] = [];
    for (const row of await rows(page).all()) {
      const b = (await row.boundingBox())!;
      if (b.y >= box.y && b.y + b.height <= box.y + box.height) seen.push(row);
    }
    return seen[skip];
  };
  async function change(skip: number, tap: Tap) {
    const row = await inView(skip);
    const title = (await row.getAttribute("aria-label"))!.match(/^\d+\. (.*), /)![1];
    await row.click();
    const group = page.getByRole("group", { name: `How was ${title}?` });
    const answer = button(group, word[tap]);
    await expect(answer).toBeVisible();
    const before = await scroll();
    await answer.click();
    await expect(group).toHaveCount(0);
    return { title, before };
  }
  // Up and out of sight, ...
  const up = await change(3, "loved");
  await expect.poll(async () => (await order(page))[0].title).toBe(up.title);
  expect(await scroll()).toBe(up.before);
  // ... down and out of sight, ...
  const down = await change(3, "meh");
  await expect.poll(async () => (await order(page)).at(-1)!.title).toBe(down.title);
  expect(await scroll()).toBe(down.before);
  // ... and to a place that is in view: a lower number than the other Loved film, so first.
  await list.evaluate((el) => (el.scrollTop = 0));
  const near = await change(5, "loved");
  await expect.poll(async () => (await order(page)).findIndex((r) => r.title === near.title)).toBe(0);
  expect(await scroll()).toBe(near.before);
});

test("a very long title takes two lines and nothing scrolls sideways", async ({ page }) => {
  await freshOwner(page);
  const long = "Supercalifragilisticexpialidocious".repeat(4);
  const wordy = "The Extraordinarily Long and Winding Title of a Film That Goes On and On and On Forever and Ever";
  const film = (id: number, title: string) => ({ id, title, year: 1999, posterPath: null, tap: "loved", imdbId: "tt0000001", imdbRating: 7.7 });
  await page.route("**/api/my-films", (route) =>
    route.fulfill({ json: { ranking: [film(1, long), film(2, wordy)], unsorted: [{ id: 3, title: long, year: 1999, posterPath: null, imdbId: "tt0000001", skipped: false }], taste: [] } }),
  );
  await page.goto("/my-films");
  await expect(rows(page)).toHaveCount(2);
  await expectNoSidewaysScroll(page);
  for (const row of await lines(page).all()) {
    expect((await row.boundingBox())!.height).toBeLessThanOrEqual(80);
    const [scrollW, clientW] = await row.evaluate((el) => [el.scrollWidth, el.clientWidth]);
    expect(scrollW).toBeLessThanOrEqual(clientW);
  }
  await rows(page).first().click();
  await expectNoSidewaysScroll(page);
  await part(page, "Unsorted").click();
  await expectNoSidewaysScroll(page);
  await rows(page).first().click();
  await expectNoSidewaysScroll(page);
});

test("leaving the tab and coming back reads the films again, closes the row, and keeps the part chosen", async ({ page }) => {
  await ranked(page, ["loved", "liked"]);
  await part(page, "Taste").click();
  await openTab(page, "For you");
  await setPlace(owner(), 2, sorted("loved"));
  await openTab(page, "My films");
  await expect(part(page, "Taste")).toHaveAttribute("aria-pressed", "true");
  await part(page, "Ranking").click();
  await expect(rows(page)).toHaveCount(2);
  expect((await order(page)).map((r) => r.answer)).toEqual(["Loved", "Loved"]);
  await rowOf(page, "Film 1").click();
  await openTab(page, "Watchlist");
  await openTab(page, "My films");
  await expect(rowOf(page, "Film 1")).toHaveAttribute("aria-expanded", "false");
});

test.describe("Add a film", () => {
  test("it opens from the top row with My films marked and a way back", async ({ page }) => {
    await ranked(page, ["loved"]);
    await page.getByRole("link", { name: "Add a film" }).click();
    await expect(page).toHaveURL(/\/my-films\/add$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Add a film");
    await expect(page.getByRole("navigation", { name: "Tabs" }).getByRole("link", { name: "My films" })).toHaveAttribute("aria-current", "page");
    await expect(field(page)).toBeFocused();
    await page.getByRole("link", { name: "Back to My films" }).click();
    await expect(page).toHaveURL(/\/my-films$/);
    await expect(page.getByRole("heading", { level: 1, name: "My films" })).toBeVisible();
  });

  async function addAs(page: Page, title: string, choose: string) {
    await page.getByRole("link", { name: "Add a film" }).click();
    await field(page).fill(title);
    await expect(page.getByText("Searching")).toHaveCount(0);
    await page.getByRole("button", { name: `Seen it, ${title}` }).click();
    await button(page.getByRole("group", { name: `How was ${title}?` }), choose).click();
  }

  test("a film added as Loved shows in the ranking when its add ends, also after the owner was back already", async ({ page }) => {
    await ranked(page, ["liked", "meh"]);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/library/*", async (route) => {
      if (route.request().method() === "POST") await gate;
      await route.continue();
    });
    await addAs(page, "Film 4", "Loved");
    await page.getByRole("link", { name: "Back to My films" }).click();
    await expect(rows(page)).toHaveCount(2);
    release();
    await expect.poll(() => titles(page)).toEqual(["Film 4", "Film 1", "Film 2"]);
  });

  test("a film added with Skip shows on top of Unsorted", async ({ page }) => {
    await freshOwner(page, { 1: sorted("liked") });
    await page.goto("/my-films");
    await addAs(page, "Film 4", "Skip");
    await page.getByRole("link", { name: "Back to My films" }).click();
    await part(page, "Unsorted").click();
    await expect(rows(page).first()).toHaveAccessibleName(/^Film 4/);
  });

  test.describe("when the add fails", () => {
    test.use({ allowErrors: true });
    test("a failed add as seen shows 'Couldn't add' with Try again in every part, and a new try works", async ({ page }) => {
      await ranked(page, ["loved"]);
      await page.route("**/api/library/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
      await addAs(page, "Film 5", "Liked");
      await page.getByRole("link", { name: "Back to My films" }).click();
      for (const name of ["Ranking", "Taste", "Unsorted"] as const) {
        await part(page, name).click();
        await expect(page.getByText("Couldn't add Film 5")).toBeVisible();
      }
      await page.unroute("**/api/library/*");
      await button(page, "Try again, Film 5").click();
      await expect(page.getByText("Couldn't add Film 5")).toHaveCount(0);
      await part(page, "Ranking").click();
      await expect(rowOf(page, "Film 5")).toBeVisible();
    });

    test("a failed add to the watchlist shows nothing on My films", async ({ page }) => {
      await ranked(page, ["loved"]);
      await page.route("**/api/library/*", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
      await page.getByRole("link", { name: "Add a film" }).click();
      await field(page).fill("Film 6");
      await expect(page.getByText("Searching")).toHaveCount(0);
      await page.getByRole("button", { name: "Watchlist, Film 6" }).click();
      await expect(page.getByText("Not saved. Try again")).toBeVisible();
      await page.getByRole("link", { name: "Back to My films" }).click();
      await expect(rows(page)).toHaveCount(1);
      // The search page may still be kept, hidden, behind this one.
      await expect(page.getByText(/Film 6/).locator("visible=true")).toHaveCount(0);
    });
  });
});

test.describe("when the films cannot be read", () => {
  test.use({ allowErrors: true });
  test("it says so with Try again, and the films show when it works", async ({ page }) => {
    await freshOwner(page, { 1: sorted("loved") });
    await page.route("**/api/my-films", (route) => route.abort());
    await page.goto("/my-films");
    await expect(page.getByText("Couldn't load your films. Check your connection.")).toBeVisible();
    await page.unroute("**/api/my-films");
    await button(page, "Try again").click();
    await expect(rows(page)).toHaveCount(1);
  });

  test("coming back while offline keeps the older list and says Offline", async ({ page }) => {
    await ranked(page, ["loved", "liked"]);
    await openTab(page, "For you");
    await page.route("**/api/my-films", (route) => route.abort());
    await openTab(page, "My films");
    await expect(page.getByText("Offline", { exact: true })).toBeVisible();
    await expect(rows(page)).toHaveCount(2);
  });
});

test("films with real titles and posters number from 1", async ({ page }) => {
  const ids = await firstFilms(12);
  await freshOwner(page, Object.fromEntries(ids.map((id, at) => [id, sorted(at < 4 ? "loved" : at < 8 ? "liked" : "meh")])));
  await page.goto("/my-films");
  await expect(rows(page)).toHaveCount(12);
  await expectNoSidewaysScroll(page);
  expect((await order(page)).map((r) => r.number)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
});
