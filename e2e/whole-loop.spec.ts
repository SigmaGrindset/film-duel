import type { Page } from "@playwright/test";
import { afterNewFilm, expect, freshOwner, halves, note, openTab, savedDuels, test } from "./helpers";

const answer = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The names of the two films on the duel screen, like "Film 12, 2001". */
const onScreen = (page: Page) => halves(page).evaluateAll((all) => all.map((h) => h.getAttribute("aria-label")!));

/**
 * 12 films make 66 pairs and 3 are answered. A pair does not come twice while a new one is left (src/taste/pairs.ts), so after
 * 63 pairs without the new film only its pairs are new: it is on screen at the 64th pair at the latest.
 */
const MOST_DUELS_TO_MEET = 12 * 11 / 2 - 3 + 1;

test("a first evening: sort, duel, find a film, watch it and meet it in a duel", async ({ page }) => {
  test.setTimeout(180_000);
  await freshOwner(page);

  // Twelve films in the quick sort: 6 Loved, 3 Liked and 3 Meh.
  await expect(page.getByText("0/210")).toBeVisible();
  const answers = [...Array(6).fill("Loved"), ...Array(3).fill("Liked"), ...Array(3).fill("Meh")];
  for (const [n, name] of answers.entries()) {
    await afterNewFilm(page);
    await answer(page, name).click();
    await expect(page.getByText(`${n + 1}/210`)).toBeVisible();
  }
  await answer(page, "Start dueling").click();

  // Three duels.
  await expect(halves(page)).toHaveCount(2);
  for (let n = 1; n <= 3; n++) {
    await afterNewFilm(page);
    await halves(page).first().click();
    await expect.poll(async () => (await savedDuels()).length).toBe(n);
  }

  // For you has cards. One goes to the watchlist.
  await openTab(page, "For you");
  const cards = page.getByRole("article");
  await expect(cards.first()).toBeVisible({ timeout: 15_000 });
  const title = await cards.first().getByRole("heading", { level: 2 }).innerText();
  await page.getByRole("button", { name: `+ Watchlist, ${title}`, exact: true }).click();

  // It is on the Watchlist. Watched and Loved.
  await openTab(page, "Watchlist");
  const mine = page.getByRole("article", { name: title, exact: true });
  await mine.getByRole("button", { name: "Watched" }).click();
  await afterNewFilm(page);
  await mine.getByRole("button", { name: "Loved", exact: true }).click();
  await expect(note(page)).toContainText(`You loved ${title}`);

  // It is Loved in the ranking of My films.
  await openTab(page, "My films");
  await expect(page.getByRole("button", { name: new RegExp(`^\\d+\\. ${escaped(title)}, Loved$`) })).toBeVisible();

  // A later duel pair has it. Pairs do not repeat while a new one exists, so it comes.
  await openTab(page, "Duel");
  const mineOnScreen = new RegExp(`^${escaped(title)}(, \\d{4})?$`);
  let met = false;
  for (let n = 0; n < MOST_DUELS_TO_MEET && !met; n++) {
    await expect(halves(page)).toHaveCount(2);
    met = (await onScreen(page)).some((name) => mineOnScreen.test(name));
    if (!met) {
      await afterNewFilm(page);
      await halves(page).first().click();
    }
  }
  expect(met).toBe(true);
});
