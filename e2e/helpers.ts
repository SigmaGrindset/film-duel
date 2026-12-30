import { randomUUID } from "node:crypto";
import { expect, test as base, type Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { saveDetails } from "@/server/films";
import { setDueling, setPlace, type Place } from "@/server/library";
import { filmDetails } from "@/server/tmdb";
import { readWatched } from "../scripts/watched-films";
import { loginCookies } from "./login";

/** A small picture, so no test reaches the real image server. */
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="342" height="513"><rect width="342" height="513" fill="#456"/></svg>';

/** Fails any test whose page logs an error, unless the test cuts the connection itself. */
export const test = base.extend<{ allowErrors: boolean; noErrors: void; posters: void }>({
  allowErrors: [false, { option: true }],
  // Logging in is limited to a few tries per address, so every test comes from its own.
  extraHTTPHeaders: async ({}, run) => {
    const part = () => Math.floor(Math.random() * 254) + 1;
    await run({ "x-forwarded-for": `10.${part()}.${part()}.${part()}` });
  },
  posters: [
    async ({ context }, run) => {
      await context.route("https://image.tmdb.org/**", (route) => route.fulfill({ contentType: "image/svg+xml", body: picture }));
      await run();
    },
    { auto: true },
  ],
  noErrors: [
    async ({ page, allowErrors }, run) => {
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(String(e)));
      await run();
      if (!allowErrors) expect(errors).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const owner = () => process.env.OWNER_EMAIL!.toLowerCase();

/**
 * Starts from a known place: the owner's duels, hidden premises, settings and library are wiped, the 210 films are back
 * as unsorted, and the given films are in the given places (a film TMDB's fake knows is stored first when it's new).
 * Then the owner logs in and opens the first page.
 */
export async function freshOwner(page: Page, places: Record<number, Place> = {}) {
  const pool = getPool();
  const email = owner();
  for (const table of ["duels", "hidden_premises", "settings", "library"]) await pool.query(`delete from ${table} where owner_email = $1`, [email]);
  await pool.query(
    "insert into library (owner_email, film_id, state) select $1, id, 'unsorted' from films where imdb_id = any($2)",
    [email, readWatched().map((w) => w.imdbId)],
  );
  const ids = Object.keys(places).map(Number);
  const stored = await pool.query<{ id: number }>("select id from films where id = any($1)", [ids]);
  for (const id of ids.filter((id) => !stored.rows.some((r) => r.id === id))) await saveDetails(await filmDetails(id));
  for (const id of ids) await setPlace(email, id, places[id]);
  await page.context().addCookies(await loginCookies(email));
  await page.goto("/");
}

/** The films the quick sort shows first, best known first. Made for the 210, whatever state the owner's library is in. */
export async function firstFilms(count: number): Promise<number[]> {
  const { rows } = await getPool().query<{ id: number }>(
    "select id from films where imdb_id = any($1) order by imdb_votes desc nulls last, id limit $2",
    [readWatched().map((w) => w.imdbId), count],
  );
  return rows.map((r) => r.id);
}

/** The owner has 12 sorted films and has started dueling, and the duel screen is open. Routes set up before this call apply to its first requests. */
export async function duelingStarted(page: Page, count = 12) {
  const ids = await firstFilms(count);
  await freshOwner(page, Object.fromEntries(ids.map((id) => [id, liked])));
  await setDueling(owner(), true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Duel" })).toBeVisible();
}

/** The two films on the duel screen. */
export const halves = (page: Page) => page.locator("button.half");

/** How many duels the owner has saved. */
export async function savedDuels(): Promise<{ winner: string; film_a: number; film_b: number; id: string }[]> {
  const { rows } = await getPool().query("select id, film_a, film_b, winner from duels where owner_email = $1 order by seq", [owner()]);
  return rows;
}

/** A film sorted as "liked", for tests that need some sorted films. */
export const liked: Place = { state: "sorted", tap: "liked", skipped: false };
export const unsorted: Place = { state: "unsorted", tap: null, skipped: false };

export async function expectNoSidewaysScroll(page: Page) {
  const [content, screen] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(content).toBeLessThanOrEqual(screen);
}

export async function expectNoScroll(page: Page) {
  const [content, screen] = await page.evaluate(() => [document.documentElement.scrollHeight, window.innerHeight]);
  expect(content).toBeLessThanOrEqual(screen);
}

/** The buttons ignore taps for 250 ms after a new film appears, so a double tap can't sort two. */
export const afterNewFilm = (page: Page) => page.waitForTimeout(300);

/** What the top row says about the last thing that happened to a film. A page kept hidden behind this one may have its own. */
export const note = (page: Page) => page.locator(".note").filter({ visible: true });
/** The button in that message: "Undo", or "Undo another" after an Undo. */
export const undo = (page: Page) => note(page).getByRole("button", { name: /^Undo( another)?$/ });

export const uniqueEmail = () => `stranger-${randomUUID().slice(0, 8)}@example.com`;

/** The owner has these films Loved (the first 210 films by votes), the rest unsorted, and For you is open. */
export async function lovedFilms(page: Page, count = 8) {
  const ids = await firstFilms(count);
  await freshOwner(page, Object.fromEntries(ids.map((id) => [id, loved])));
  await page.goto("/for-you");
}

/** A film sorted as "loved". */
export const loved: Place = { state: "sorted", tap: "loved", skipped: false };

/**
 * Forgets the stored recommendations and the directors' films, as before a first visit to For you. The favourites' own
 * director links stay, so their filmographies are fetched again. Film data is shared by all tests, so this is for the ones that need it.
 */
export async function forgetSuggestions() {
  const pool = getPool();
  await pool.query("delete from recommendations");
  await pool.query("delete from directed where film_id not in (select film_id from library where owner_email = $1 and state = 'sorted')", [owner()]);
  await pool.query("update films set recommended_at = null");
  await pool.query("update directors set films_at = null");
}

/** Shows every film, whatever its rating. */
export async function noMinimumRating() {
  await getPool().query("insert into settings (owner_email, min_rating) values ($1, null) on conflict (owner_email) do update set min_rating = null", [owner()]);
}

/**
 * Taps a tab and waits until that tab's page is the one on screen. Next.js keeps the page that was left alive but
 * hidden, and every page has its own tabs, so a tap that comes right after can find the link of the old page just
 * before it is hidden, and Playwright then waits on a link nobody can see. From an add page its tab is
 * marked already, so there the end of the add page decides.
 */
export async function openTab(page: Page, name: "Duel" | "For you" | "Watchlist" | "My films") {
  const tabs = page.getByRole("navigation", { name: "Tabs" });
  const fromAdd = ["/watchlist/add", "/my-films/add"].includes(new URL(page.url()).pathname);
  await tabs.getByRole("link", { name, exact: true }).click();
  await expect(tabs.getByRole("link", { name, exact: true })).toHaveAttribute("aria-current", "page");
  if (fromAdd) await expect(page.getByRole("heading", { level: 1, name: "Add a film" })).toHaveCount(0);
}
