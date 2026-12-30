import type { Page } from "@playwright/test";
import { getPool } from "@/server/db";
import { setPlace } from "@/server/library";
import { loginCookies } from "./login";
import { openTab, duelingStarted, expect, expectNoScroll, expectNoSidewaysScroll, firstFilms, freshOwner, halves, liked, owner, savedDuels, test } from "./helpers";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The names of the two films on screen, like "Film 12, 2001" (a film without a year is just its title). */
const onScreen = (page: Page) => halves(page).evaluateAll((all) => all.map((h) => h.getAttribute("aria-label")));
const NEW_PAIR = 300;

test("a tap shows the next pair within 300 ms even when the server takes 2 seconds", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  await page.route("**/api/duels", async (route) => {
    if (route.request().method() === "POST") await new Promise((resolve) => setTimeout(resolve, 2000));
    await route.continue();
  });
  const first = await onScreen(page);
  await halves(page).first().click();
  await expect.poll(() => onScreen(page), { timeout: NEW_PAIR }).not.toEqual(first);
  // The slow answer still arrives.
  await expect.poll(async () => (await savedDuels()).length, { timeout: 5000 }).toBe(1);
});

test("Can't decide and Undo", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  await expect(button(page, "Undo")).toBeDisabled();
  const first = await onScreen(page);
  await button(page, "Can't decide").click();
  await expect.poll(() => onScreen(page)).not.toEqual(first);
  await expect.poll(async () => (await savedDuels()).map((d) => d.winner)).toEqual(["draw"]);
  await page.waitForTimeout(NEW_PAIR);
  await button(page, "Undo").click();
  await expect.poll(() => onScreen(page)).toEqual(first);
  await expect(button(page, "Undo")).toBeDisabled();
  await expect.poll(async () => (await savedDuels()).length).toBe(0);
});

test("tapping the left poster is a win for the left film, and the right one for the right", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  await halves(page).first().click();
  await page.waitForTimeout(NEW_PAIR);
  await halves(page).last().click();
  await expect.poll(async () => (await savedDuels()).map((d) => d.winner)).toEqual(["a", "b"]);
});

test("the arrow keys choose a film or neither, and Z and Ctrl+Z undo", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  const first = await onScreen(page);
  for (const key of ["ArrowLeft", "ArrowRight", "ArrowDown"]) {
    const before = await onScreen(page);
    await page.keyboard.press(key);
    await expect.poll(() => onScreen(page)).not.toEqual(before);
    await page.waitForTimeout(NEW_PAIR);
  }
  await expect.poll(async () => (await savedDuels()).map((d) => d.winner)).toEqual(["a", "b", "draw"]);
  for (const key of ["z", "Control+z", "z"]) {
    await page.keyboard.press(key);
    await page.waitForTimeout(NEW_PAIR);
  }
  expect(await onScreen(page)).toEqual(first);
  await expect.poll(async () => (await savedDuels()).length).toBe(0);
  // Not from another tab.
  await openTab(page, "My films");
  await page.keyboard.press("ArrowLeft");
  await page.waitForTimeout(400);
  expect(await savedDuels()).toHaveLength(0);
});

test("Undo goes back through several answers in a row", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  const seen = [await onScreen(page)];
  for (let n = 0; n < 3; n++) {
    await button(page, "Can't decide").click();
    await expect.poll(() => onScreen(page)).not.toEqual(seen.at(-1));
    seen.push(await onScreen(page));
    await page.waitForTimeout(NEW_PAIR);
  }
  for (const pair of seen.slice(0, 3).reverse()) {
    await button(page, "Undo").click();
    await expect.poll(() => onScreen(page)).toEqual(pair);
    await page.waitForTimeout(NEW_PAIR);
  }
  await expect(button(page, "Undo")).toBeDisabled();
  await expect.poll(async () => (await savedDuels()).length).toBe(0);
});

test("no IMDb rating and no overview on the page or in the answers", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  const text = await page.locator("body").innerText();
  expect(text).not.toMatch(/imdb|\d\.\d\/10/i);
  await expect(page.locator('a[href*="imdb"]')).toHaveCount(0);
  const body = await (await page.request.get("/api/duels")).text();
  expect(body).not.toMatch(/imdb|overview|rating/i);
});

test("each film is one button named by its title and year, and the page's only heading is Duel", async ({ page }) => {
  await duelingStarted(page);
  await expect(page.getByRole("heading")).toHaveText("Duel");
  for (const name of await onScreen(page)) expect(name).toMatch(/^Film \d+, \d{4}$/);
  for (const half of await halves(page).all()) expect((await half.boundingBox())!.height).toBeGreaterThanOrEqual(48);
});

test.describe("offline", () => {
  test.use({ allowErrors: true });

  test("says Offline, keeps duels going, and sends the answers when the connection is back", async ({ page, context }) => {
    await duelingStarted(page);
    await expect(halves(page)).toHaveCount(2);
    await expect(page.getByRole("status")).toHaveCount(0);
    await context.setOffline(true);
    await button(page, "Can't decide").click();
    await expect(page.getByRole("status")).toHaveText("Offline");
    await page.waitForTimeout(NEW_PAIR);
    await halves(page).first().click();
    await expect(halves(page)).toHaveCount(2);
    expect(await savedDuels()).toEqual([]);
    await context.setOffline(false);
    await expect.poll(async () => (await savedDuels()).map((d) => d.winner), { timeout: 8000 }).toEqual(["draw", "a"]);
    await expect(page.getByRole("status")).toHaveCount(0);
  });

  test("answers kept in the phone are sent after a restart", async ({ page }) => {
    await duelingStarted(page);
    await expect(halves(page)).toHaveCount(2);
    await page.route("**/api/duels", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
    await button(page, "Can't decide").click();
    await expect(page.getByRole("status")).toHaveText("Offline");
    await page.unroute("**/api/duels");
    await page.reload();
    await expect.poll(async () => (await savedDuels()).map((d) => d.winner), { timeout: 8000 }).toEqual(["draw"]);
  });

  test("answers kept in the phone are also sent when the tab shows the quick sort", async ({ page }) => {
    const [a, b, c] = await firstFilms(3);
    await freshOwner(page, { [a]: liked, [b]: liked, [c]: liked });
    await expect(page.getByText("3/210")).toBeVisible();
    const op = { type: "answer", id: crypto.randomUUID(), a, b, winner: "b" };
    await page.evaluate((o) => localStorage.setItem("film-duel-outbox", JSON.stringify([o])), op);
    await page.reload();
    await expect.poll(async () => (await savedDuels()).map((d) => [d.film_a, d.film_b, d.winner]), { timeout: 8000 }).toEqual([[a, b, "b"]]);
  });

  test("when the login has ended the answer waits, and is saved after logging in again", async ({ page, context }) => {
    await duelingStarted(page);
    await expect(halves(page)).toHaveCount(2);
    await context.clearCookies();
    await halves(page).first().click();
    await expect(page.getByRole("button", { name: "Log in with Google" })).toBeVisible();
    expect(await savedDuels()).toEqual([]);
    await context.addCookies(await loginCookies(owner()));
    await page.goto("/");
    await expect.poll(async () => (await savedDuels()).map((d) => d.winner), { timeout: 8000 }).toEqual(["a"]);
  });

  test("a first load that fails says so and loads on Try again", async ({ page }) => {
    await page.route("**/api/duels", (route) => route.abort());
    await duelingStarted(page);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't find films" })).toContainText("Check your connection");
    await expect(page.getByRole("navigation")).toBeVisible();
    await page.unroute("**/api/duels");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(halves(page)).toHaveCount(2);
  });
});

test("two clicks 50 ms apart on the same poster save one duel", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  const box = (await halves(page).first().boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // Clicked from inside the page: on a busy computer two clicks sent from here can be much further apart.
  await page.evaluate(async ([x, y]) => {
    const click = () => document.elementFromPoint(x, y)!.closest("button")!.click();
    click();
    await new Promise((done) => setTimeout(done, 50));
    click();
  }, [x, y]);
  await page.waitForTimeout(800);
  expect(await savedDuels()).toHaveLength(1);
});

test("with fewer than 2 sorted films a sentence says so", async ({ page }) => {
  const [a] = await firstFilms(1);
  await freshOwner(page, { [a]: liked });
  await getPool().query("insert into settings (owner_email, dueling) values ($1, true) on conflict (owner_email) do update set dueling = true", [owner()]);
  await page.reload();
  await expect(page.getByText("Sort at least 2 films")).toBeVisible();
  await expect(page.getByRole("heading")).toHaveText("Duel");
});

test("coming back to the tab keeps the pair on screen and asks for new ones behind it", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  const first = await onScreen(page);
  const asked: string[] = [];
  page.on("request", (r) => r.url().includes("/api/duels?") && asked.push(new URL(r.url()).searchParams.get("waiting")!));
  await openTab(page, "My films");
  await expect(page).toHaveURL("/my-films");
  await openTab(page, "Duel");
  await expect(halves(page)).toHaveCount(2);
  expect(await onScreen(page)).toEqual(first);
  await expect.poll(() => asked.length).toBeGreaterThan(0);
  await expectNoScroll(page);
});

test("a film that was unsorted elsewhere is not in the pairs fetched when the tab is shown again", async ({ page }) => {
  await duelingStarted(page);
  await expect(halves(page)).toHaveCount(2);
  await openTab(page, "My films");
  await expect(page).toHaveURL("/my-films");
  // On "another tab" everything but the first two films is unsorted.
  const [a, b, ...rest] = await firstFilms(12);
  for (const id of rest) await setPlace(owner(), id, { state: "unsorted", tap: null, skipped: false });
  const fetched = page.waitForResponse((r) => r.url().includes("/api/duels") && r.request().method() === "GET");
  await openTab(page, "Duel");
  const { pairs } = await (await fetched).json();
  expect(pairs.length).toBeGreaterThan(0);
  expect(new Set(pairs.flat().map((f: { id: number }) => f.id))).toEqual(new Set([a, b]));
});

test.describe("fits the screen", () => {
  const long = "The Extraordinarily Long and Winding Title of a Film That Goes On and On Forever, Part Two";
  for (const height of [740, 640]) {
    test(`two long titles and a film without a poster at 360 by ${height}, no scrolling`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height });
      // The first pair: two long titles. Then every later pair has a film without a poster.
      let served = 0;
      await page.route("**/api/duels", async (route) => {
        if (route.request().method() !== "GET") return route.continue();
        const response = await route.fetch();
        const { pairs } = await response.json();
        pairs.forEach((pair: { title: string; posterPath: string | null }[], n: number) => {
          if (served === 0 && n === 0) pair.forEach((film) => (film.title = long));
          else pair[0].posterPath = null;
        });
        served++;
        await route.fulfill({ response, json: { pairs } });
      });
      await duelingStarted(page);
      await expect(halves(page)).toHaveCount(2);
      for (let n = 0; n < 2; n++) {
        await expectNoSidewaysScroll(page);
        await expectNoScroll(page);
        const [left, right] = await Promise.all([halves(page).first(), halves(page).last()].map((h) => h.locator(".poster").boundingBox()));
        expect(left!.y).toBe(right!.y);
        expect(left!.width).toBeGreaterThan(150);
        const tabsTop = (await page.getByRole("navigation").boundingBox())!.y;
        for (const name of ["Can't decide", "Undo"]) {
          const box = (await button(page, name).boundingBox())!;
          expect(box.height, name).toBeGreaterThanOrEqual(height === 740 ? 56 : 48);
          expect(box.y + box.height, name).toBeLessThanOrEqual(tabsTop);
        }
        for (const half of await halves(page).all()) {
          const box = (await half.boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(360);
        }
        if (n === 0) {
          await expect(halves(page).first()).toHaveAttribute("aria-label", new RegExp(`^${long}`));
          await button(page, "Can't decide").click();
          await page.waitForTimeout(NEW_PAIR);
          await expect(halves(page).first().getByRole("img")).toBeVisible();
        }
      }
    });
  }

  /** The posters, the first year and the space around them, with every film's title set by `title`. */
  async function measured(page: Page, title: string) {
    await page.route("**/api/duels", async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const { pairs } = await response.json();
      pairs.forEach((pair: { title: string }[]) => pair.forEach((film) => (film.title = title)));
      await route.fulfill({ response, json: { pairs } });
    });
    await duelingStarted(page);
    await expect(halves(page)).toHaveCount(2);
    const poster = (await halves(page).first().locator(".poster").boundingBox())!;
    const year = (await halves(page).first().locator(".year").boundingBox())!;
    const top = (await page.locator(".top").boundingBox())!;
    const decide = (await button(page, "Can't decide").boundingBox())!;
    return { poster, above: poster.y - (top.y + top.height), below: decide.y - (year.y + year.height) };
  }

  test("the pair sits in the middle of the free space, and in the same place whatever the title lengths", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const short = await measured(page, "Heat");
    // Equal to within a few pixels: the gap above the posters and the gap below the year.
    expect(Math.abs(short.above - short.below)).toBeLessThanOrEqual(6);
    expect(short.above).toBeGreaterThan(40);
    await page.unrouteAll();
    const long = await measured(page, "The Extraordinarily Long and Winding Title of a Film That Goes On and On Forever, Part Two");
    expect(long.poster.y).toBeCloseTo(short.poster.y, 0);
    expect(long.poster.height).toBeCloseTo(short.poster.height, 0);
    expect(long.poster.width).toBeCloseTo(short.poster.width, 0);
  });
});
