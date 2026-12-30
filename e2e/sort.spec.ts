import { loginCookies } from "./login";
import { getPool } from "@/server/db";
import { setPlace } from "@/server/library";
import {
  afterNewFilm, expect, openTab, expectNoScroll, expectNoSidewaysScroll, firstFilms, freshOwner, liked, owner, test, uniqueEmail, unsorted,
} from "./helpers";

const paths = ["/", "/for-you", "/watchlist", "/watchlist/add", "/my-films", "/my-films/add", "/settings"];
const heading = (page: import("@playwright/test").Page) => page.getByRole("heading");
const answer = (page: import("@playwright/test").Page, name: string) => page.getByRole("button", { name, exact: true });
const notSaved = (page: import("@playwright/test").Page) => page.getByRole("alert").filter({ hasText: "Not saved. Try again" });
const alone = (ids: number[]) => Object.fromEntries(ids.map((id) => [id, liked]));

test("sorts, skips and undoes", async ({ page }) => {
  await freshOwner(page);
  await expect(page.getByText("0/210")).toBeVisible();
  await expect(answer(page, "Undo")).toBeDisabled();
  const first = await heading(page).innerText();
  await answer(page, "Loved").click();
  await expect(page.getByText("1/210")).toBeVisible();
  await expect(page.getByText("Loved: 1")).toBeVisible();
  await afterNewFilm(page);
  await answer(page, "Undo").click();
  await expect(heading(page)).toHaveText(first);
  await expect(page.getByText("0/210")).toBeVisible();
  await expect(page.getByText("Loved: 0")).toBeVisible();
  await expect(answer(page, "Undo")).toBeDisabled();
  await afterNewFilm(page);
  await answer(page, "Skip").click();
  await expect(heading(page)).not.toHaveText(first);
  await expect(page.getByText("0/210")).toBeVisible();
  await page.reload();
  await expect(heading(page)).not.toHaveText(first);
  await expect(page.getByText("0/210")).toBeVisible();
});

test("Undo goes back through every film sorted since the page opened, in the order they were sorted", async ({ page }) => {
  await freshOwner(page);
  const titles = [await heading(page).innerText()];
  for (const name of ["Meh", "Liked", "Loved"]) {
    await afterNewFilm(page);
    await answer(page, name).click();
    await expect(heading(page)).not.toHaveText(titles.at(-1)!);
    titles.push(await heading(page).innerText());
  }
  await expect(page.getByText("3/210")).toBeVisible();
  for (const title of titles.slice(0, 3).reverse()) {
    await afterNewFilm(page);
    await answer(page, "Undo").click();
    await expect(heading(page)).toHaveText(title);
  }
  await expect(page.getByText("0/210")).toBeVisible();
  await expect(answer(page, "Undo")).toBeDisabled();
  // Undo saved each earlier place, so nothing stays sorted.
  await page.reload();
  await expect(page.getByText("0/210")).toBeVisible();
  await expect(heading(page)).toHaveText(titles[0]);
});

test("a film's own tap is what is saved", async ({ page }) => {
  await freshOwner(page);
  const [a, b, c] = await firstFilms(3);
  for (const name of ["Meh", "Liked"]) {
    await answer(page, name).click();
    await afterNewFilm(page);
  }
  await answer(page, "Skip").click();
  await expect(page.getByText("2/210")).toBeVisible();
  const places = { [a]: ["sorted", "meh", false], [b]: ["sorted", "liked", false], [c]: ["unsorted", null, true] };
  await expect
    .poll(async () => {
      const { rows } = await getPool().query(
        "select film_id, state, tap, skipped from library where owner_email = $1 and (state = 'sorted' or skipped)",
        [owner()],
      );
      return Object.fromEntries(rows.map((r) => [r.film_id, [r.state, r.tap, r.skipped]]));
    })
    .toEqual(places);
});

test("the keys 1, 2, 3, S and Z do what the buttons do", async ({ page }) => {
  await freshOwner(page);
  const [a, b, c, d] = await firstFilms(4);
  await expect(page.getByText("0/210")).toBeVisible();
  const first = await heading(page).innerText();
  for (const key of ["1", "2", "3", "s"]) {
    await afterNewFilm(page);
    await page.keyboard.press(key);
  }
  await expect(page.getByText("3/210")).toBeVisible();
  const taps = async () =>
    (await getPool().query("select film_id, tap, skipped from library where owner_email = $1 and (state = 'sorted' or skipped)", [owner()])).rows
      .map((r) => `${r.film_id} ${r.skipped ? "skip" : r.tap}`)
      .sort();
  await expect.poll(taps).toEqual([`${a} meh`, `${b} liked`, `${c} loved`, `${d} skip`].sort());
  for (let n = 0; n < 4; n++) {
    await afterNewFilm(page);
    await page.keyboard.press("z");
  }
  await expect(heading(page)).toHaveText(first);
  await expect(page.getByText("0/210")).toBeVisible();
  // The screen has no rating to sway the answer, and no way to one.
  await expect(page.locator("body")).not.toContainText("IMDb");
  await expect(page.locator('a[href*="imdb"]')).toHaveCount(0);
});

test("two quick taps sort one film", async ({ page }) => {
  await freshOwner(page);
  const first = await heading(page).innerText();
  await answer(page, "Loved").click({ clickCount: 2 });
  await expect(page.getByText("1/210")).toBeVisible();
  await expect(heading(page)).not.toHaveText(first);
  await page.waitForTimeout(400);
  await expect(page.getByText("1/210")).toBeVisible();
  await expect(page.getByText("Loved: 1")).toBeVisible();
});

test.describe("when a save fails", () => {
  test.use({ allowErrors: true });

  test("the film comes back, the counts are right, and the message goes on the next tap", async ({ page }) => {
    await freshOwner(page);
    const first = await heading(page).innerText();
    await page.route("**/api/library/*", (route) => route.abort());
    await answer(page, "Loved").click();
    await expect(notSaved(page)).toBeVisible();
    await expect(heading(page)).toHaveText(first);
    await expect(page.getByText("0/210")).toBeVisible();
    await expect(page.getByText("Loved: 0")).toBeVisible();
    await expect(answer(page, "Undo")).toBeDisabled();

    await page.unroute("**/api/library/*");
    await afterNewFilm(page);
    await answer(page, "Meh").click();
    await expect(notSaved(page)).toHaveCount(0);
    await expect(page.getByText("1/210")).toBeVisible();
    await page.reload();
    await expect(page.getByText("1/210")).toBeVisible();
    await expect(page.getByText("Loved: 0")).toBeVisible();
  });

  test("a failed Undo puts the film back where it was", async ({ page }) => {
    await freshOwner(page);
    await answer(page, "Loved").click();
    await expect(page.getByText("1/210")).toBeVisible();
    await page.waitForTimeout(400);
    await page.route("**/api/library/*", (route) => route.abort());
    await afterNewFilm(page);
    await answer(page, "Undo").click();
    await expect(notSaved(page)).toBeVisible();
    await expect(page.getByText("1/210")).toBeVisible();
    await expect(page.getByText("Loved: 1")).toBeVisible();
    await expect(answer(page, "Undo")).toBeEnabled();
  });

  test("a screen that can't be loaded says so and loads on Try again", async ({ page }) => {
    await page.route("**/api/sort", (route) => route.abort());
    await freshOwner(page);
    await expect(page.getByRole("alert").filter({ hasText: "Couldn't load your films" })).toBeVisible();
    await expect(page.getByRole("navigation")).toBeVisible();
    await page.unroute("**/api/sort");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("0/210")).toBeVisible();
  });
});

test("saves arrive in tap order, so a tap and its Undo never swap", async ({ page }) => {
  await freshOwner(page);
  const [id] = await firstFilms(1);
  // The first save is slow. The Undo behind it must wait for it.
  let slowed = false;
  await page.route("**/api/library/*", async (route) => {
    if (!slowed) {
      slowed = true;
      await new Promise((resolve) => setTimeout(resolve, 700));
    }
    await route.continue();
  });
  await answer(page, "Loved").click();
  await afterNewFilm(page);
  await answer(page, "Undo").click();
  await expect.poll(async () => (await getPool().query("select state from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0].state, { timeout: 5000 }).toBe("unsorted");
  await page.waitForTimeout(300);
  expect((await getPool().query("select state, tap from library where owner_email = $1 and film_id = $2", [owner(), id])).rows[0]).toEqual({ state: "unsorted", tap: null });
});

test("dueling unlocks at 10 sorted films, and starting it sticks", async ({ page }) => {
  const nine = await firstFilms(9);
  await freshOwner(page, alone(nine));
  await expect(page.getByText("9/210")).toBeVisible();
  await expect(page.getByRole("button", { name: "Start dueling" })).toHaveCount(0);
  await answer(page, "Meh").click();
  await expect(page.getByText("10/210")).toBeVisible();
  const start = page.getByRole("button", { name: "Start dueling" });
  await expect(start).toBeVisible();
  expect((await start.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await start.click();
  await expect(heading(page)).toHaveText("Duel");
  await expect(answer(page, "Meh")).toHaveCount(0);
  await page.reload();
  await expect(heading(page)).toHaveText("Duel");
  expect((await getPool().query("select dueling from settings where owner_email = $1", [owner()])).rows).toEqual([{ dueling: true }]);
});

test("with every film sorted and 10 or more of them, the duel side shows", async ({ page }) => {
  const all = await firstFilms(210);
  await freshOwner(page, alone(all));
  await expect(heading(page)).toHaveText("Duel");
});

test("with no films left and fewer than 10 sorted, a sentence shows and Undo still works", async ({ page }) => {
  const all = await firstFilms(210);
  const skipped = Object.fromEntries(all.slice(1).map((id) => [id, { ...unsorted, skipped: true }]));
  test.setTimeout(60_000);
  await freshOwner(page, skipped);
  await expect(page.getByText("0/210")).toBeVisible();
  await answer(page, "Loved").click();
  await expect(page.getByText("No films left to sort")).toBeVisible();
  await expect(page.getByText("1/210")).toBeVisible();
  await afterNewFilm(page);
  await answer(page, "Undo").click();
  await expect(page.getByText("No films left to sort")).toHaveCount(0);
  await expect(page.getByText("0/210")).toBeVisible();
});

test("a film without a poster shows its title", async ({ page }) => {
  await freshOwner(page, { 9001: unsorted });
  await getPool().query("update films set imdb_votes = 99999999 where id = 9001");
  await page.reload();
  await expect(heading(page)).toHaveText("Film 9001");
  const poster = page.getByRole("img", { name: "Film 9001" });
  await expect(poster).toBeVisible();
  await expect(poster).toContainText("Film 9001");
  await expectNoSidewaysScroll(page);
});

test("a film with a poster loads it from TMDB's image server, and the next ones are loaded ahead", async ({ page }) => {
  const asked: string[] = [];
  await page.route("https://image.tmdb.org/**", (route) => {
    asked.push(new URL(route.request().url()).pathname);
    return route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="3"/>' });
  });
  const [a, b, c] = await firstFilms(3);
  await freshOwner(page);
  await expect(heading(page)).toBeVisible();
  await expect.poll(() => asked).toEqual(expect.arrayContaining([`/t/p/w342/poster${a}.jpg`, `/t/p/w342/poster${b}.jpg`, `/t/p/w342/poster${c}.jpg`]));
});

test("the tabs show where you are, and Settings opens from the gear", async ({ page }) => {
  await freshOwner(page);
  const tabs = page.getByRole("navigation");
  for (const [name, path] of [["Duel", "/"], ["For you", "/for-you"], ["Watchlist", "/watchlist"], ["My films", "/my-films"]] as const) {
    await openTab(page, name);
    await expect(page).toHaveURL(path);
    await expect(tabs.locator("[aria-current=page]")).toHaveText(name);
    await expect(tabs.locator("[aria-current=page]")).toHaveCount(1);
    for (const link of await tabs.getByRole("link").all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    if (path !== "/") await expect(heading(page)).toHaveText(name);
    const gear = page.getByRole("link", { name: "Settings" });
    const box = (await gear.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.x + box.width).toBeGreaterThan(300);
  }
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL("/settings");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
  await expect(tabs.locator("[aria-current=page]")).toHaveCount(0);
  await expectNoSidewaysScroll(page);
});

test("coming back to the Duel tab loads again, so a change from another tab shows up", async ({ page }) => {
  await freshOwner(page);
  const [id] = await firstFilms(1);
  await expect(page.getByText("0/210")).toBeVisible();
  await openTab(page, "My films");
  await expect(page).toHaveURL("/my-films");
  await setPlace(owner(), id, { state: "sorted", tap: "loved", skipped: false });
  await openTab(page, "Duel");
  await expect(page.getByText("1/210")).toBeVisible();
  await expect(page.getByText("Loved: 1")).toBeVisible();
});

test.describe("leaving the Duel tab while a save is running", () => {
  test.use({ allowErrors: true });

  async function tapAndComeBack(page: import("@playwright/test").Page, finish: "continue" | "abort") {
    await freshOwner(page);
    const first = await heading(page).innerText();
    await page.route("**/api/library/*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await (finish === "abort" ? route.abort() : route.continue());
    });
    await answer(page, "Loved").click();
    await expect(page.getByText("1/210")).toBeVisible();
    await openTab(page, "My films");
    await expect(page).toHaveURL("/my-films");
    await openTab(page, "Duel");
    return first;
  }

  test("the film does not reappear while the save runs, and stays sorted when it works", async ({ page }) => {
    const first = await tapAndComeBack(page, "continue");
    await expect(page.getByText("1/210")).toBeVisible();
    await expect(heading(page)).not.toHaveText(first);
    await page.waitForTimeout(2500);
    await expect(page.getByText("1/210")).toBeVisible();
    await expect(heading(page)).not.toHaveText(first);
    await expect(notSaved(page)).toHaveCount(0);
  });

  test("when that save fails, the film comes back with the message", async ({ page }) => {
    const first = await tapAndComeBack(page, "abort");
    await expect(page.getByText("1/210")).toBeVisible();
    await expect(heading(page)).not.toHaveText(first);
    await expect(notSaved(page)).toBeVisible();
    await expect(heading(page)).toHaveText(first);
    await expect(page.getByText("0/210")).toBeVisible();
  });
});

test("a slow load that started before a tap does not undo it", async ({ page }) => {
  await freshOwner(page);
  await openTab(page, "My films");
  await expect(page).toHaveURL("/my-films");
  // The answer to this load was read before the tap below and arrives after it.
  await page.route("**/api/sort", async (route) => {
    const response = await route.fetch();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({ response });
  });
  await openTab(page, "Duel");
  await expect(answer(page, "Loved")).toBeVisible();
  await answer(page, "Loved").click();
  await expect(page.getByText("1/210")).toBeVisible();
  await page.waitForTimeout(2000);
  await expect(page.getByText("1/210")).toBeVisible();
  await expect(page.getByText("Loved: 1")).toBeVisible();
});

test("the frame shows at once while the films load", async ({ page }) => {
  await page.route("**/api/sort", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await freshOwner(page);
  await expect(page.getByRole("status")).toHaveText("Opening your films");
  await expect(page.getByRole("navigation")).toBeVisible();
  await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();
  await expect(page.getByText("0/210")).toBeVisible();
  await expect(page.getByRole("status")).toHaveCount(0);
});

test.describe("when the login has ended", () => {
  test.use({ allowErrors: true });

  test("the next tap leads to the login", async ({ page, context }) => {
    await freshOwner(page);
    await expect(page.getByText("0/210")).toBeVisible();
    await context.clearCookies();
    await answer(page, "Loved").click();
    await expect(page.getByRole("button", { name: "Log in with Google" })).toBeVisible();
    await expect(page).toHaveURL("/");
  });

  test("from another tab, the tap leads there too", async ({ page, context }) => {
    await freshOwner(page);
    await expect(page.getByText("0/210")).toBeVisible();
    await openTab(page, "My films");
    await expect(page).toHaveURL("/my-films");
    await openTab(page, "Duel");
    await expect(answer(page, "Loved")).toBeVisible();
    await context.clearCookies();
    await answer(page, "Loved").click();
    await expect(page.getByRole("button", { name: "Log in with Google" })).toBeVisible();
  });
});

test("the quick sort fits the screen without scrolling, with a long title, at 360 by 740 and by 640", async ({ page }) => {
  const [id] = await firstFilms(1);
  const original = (await getPool().query<{ title: string }>("select title from films where id = $1", [id])).rows[0].title;
  await getPool().query("update films set title = $2 where id = $1", [id, "The Extraordinarily Long and Winding Title of a Film That Goes On and On Forever, Part Two"]);
  try {
    for (const height of [740, 640]) {
      await page.setViewportSize({ width: 360, height });
      // With 10 sorted films the extra button shows too.
      await freshOwner(page, alone((await firstFilms(11)).slice(1)));
      await expect(heading(page)).toContainText("Extraordinarily");
      await expect(page.getByRole("button", { name: "Start dueling" })).toBeVisible();
      await expectNoSidewaysScroll(page);
      await expectNoScroll(page);
      for (const [name, least] of [["Meh", 56], ["Liked", 56], ["Loved", 56], ["Skip", 48], ["Undo", 48], ["Start dueling", 48]] as const) {
        const box = (await page.getByRole("button", { name, exact: true }).boundingBox())!;
        expect(box.height, name).toBeGreaterThanOrEqual(least);
        expect(box.y + box.height, name).toBeLessThanOrEqual(height);
      }
      const poster = (await page.locator("img.poster").boundingBox())!;
      expect(poster.height).toBeGreaterThan(150);
      await freshOwner(page);
      await expectNoScroll(page);
    }
  } finally {
    await getPool().query("update films set title = $2 where id = $1", [id, original]);
  }
});

test("the page's own HTML holds no film", async ({ page }) => {
  await freshOwner(page);
  for (const path of paths) {
    const html = await (await page.request.get(path)).text();
    expect(html).not.toMatch(/Film \d{1,4}\b/);
  }
});

test("without a login, every page shows only the login", async ({ page }) => {
  for (const path of paths) {
    await page.goto(path);
    await expect(page).toHaveTitle("Film Duel");
    await expect(heading(page)).toHaveText("Film Duel");
    await expect(page.getByText("Sort the films you have seen")).toBeVisible();
    await expect(page.getByRole("button", { name: "Log in with Google" })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link")).toHaveCount(0);
    await expect(page.getByText("Privacy")).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    const html = await (await page.request.get(path)).text();
    expect(html).not.toMatch(/Film \d{1,4}\b/);
  }
});

test("a stranger sees that they aren't invited", async ({ page, context }) => {
  const email = uniqueEmail();
  await context.addCookies(await loginCookies(email));
  for (const path of paths) {
    await page.goto(path);
    await expect(heading(page)).toHaveText("Not invited yet");
    await expect(page.getByText(email)).toBeVisible();
    await expect(page.getByRole("button", { name: "Use another account" })).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);
    await expectNoSidewaysScroll(page);
    const html = await (await page.request.get(path)).text();
    expect(html).not.toMatch(/Film \d{1,4}\b/);
  }
});

test("the login button goes to Google", async ({ page }) => {
  await page.route("https://accounts.google.com/**", (route) => route.fulfill({ body: "Google" }));
  await page.goto("/");
  await page.getByRole("button", { name: "Log in with Google" }).click();
  await page.waitForURL("https://accounts.google.com/**");
  expect(new URL(page.url()).searchParams.get("client_id")).toBe("test-client");
});

test("when Google sends you back with an error, the login says so", async ({ page }) => {
  await page.goto("/?error=access_denied");
  await expect(page.getByRole("alert").filter({ hasText: "The login didn't go through. Try again." })).toBeVisible();
});
