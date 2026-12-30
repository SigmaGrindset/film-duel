import type { Page } from "@playwright/test";
import { expect, expectNoSidewaysScroll, freshOwner, openTab, test } from "./helpers";

const DARK = "rgb(11, 11, 15)";
const LIGHT = "rgb(243, 242, 246)";
const background = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
/** The colour of the browser's own bar. There must be one such tag. */
const bar = (page: Page) => page.locator('meta[name="theme-color"]').evaluateAll((all) => all.map((m) => m.getAttribute("content")));
const toLight = (page: Page) => page.getByRole("button", { name: "Light mode" });
const toDark = (page: Page) => page.getByRole("button", { name: "Dark mode" });
const choice = (page: Page, name: string) => page.getByRole("group", { name: "Appearance" }).getByRole("button", { name, exact: true });

/** Writes down every background the page is painted with, from its very first frame. */
async function watchPaint(page: Page) {
  await page.addInitScript(() => {
    const seen = new Set<string>();
    (window as unknown as { seen: Set<string> }).seen = seen;
    const look = () => {
      if (document.body) seen.add(getComputedStyle(document.body).backgroundColor);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
}
const painted = (page: Page) => page.evaluate(() => [...(window as unknown as { seen: Set<string> }).seen]);

test.describe("on a light device", () => {
  test.use({ colorScheme: "light" });

  test("it starts dark; one tap makes it light, on every page and after a reload, without a dark flash, and one tap back", async ({ page }) => {
    await freshOwner(page);
    await expect(page.getByText("0/210")).toBeVisible();
    expect(await background(page)).toBe(DARK);
    await toLight(page).click();
    expect(await background(page)).toBe(LIGHT);
    expect(await bar(page)).toEqual(["#f3f2f6"]);
    for (const tab of ["For you", "Watchlist", "My films"] as const) {
      await openTab(page, tab);
      expect(await background(page)).toBe(LIGHT);
      expect(await bar(page)).toEqual(["#f3f2f6"]);
      await expect(toDark(page)).toBeVisible();
      await expect(toLight(page)).toHaveCount(0);
    }
    await watchPaint(page);
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "My films" })).toBeVisible();
    await expect(toDark(page)).toBeVisible();
    expect(await painted(page)).toEqual([LIGHT]);
    expect(await bar(page)).toEqual(["#f3f2f6"]);
    await toDark(page).click();
    expect(await background(page)).toBe(DARK);
    await page.reload();
    await expect(toLight(page)).toBeVisible();
    expect(await painted(page)).toEqual([DARK]);
  });
});

test("Settings has Dark, Light and Same as device, which follows the device", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await freshOwner(page);
  await page.goto("/settings");
  await expect(choice(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await choice(page, "Same as device").click();
  await expect(choice(page, "Same as device")).toHaveAttribute("aria-pressed", "true");
  await expect(choice(page, "Dark")).toHaveAttribute("aria-pressed", "false");
  expect(await background(page)).toBe(DARK);
  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(() => background(page)).toBe(LIGHT);
  await page.reload();
  await expect(choice(page, "Same as device")).toHaveAttribute("aria-pressed", "true");
  expect(await background(page)).toBe(LIGHT);
  // The switch in the top row and the choice here say the same.
  await toDark(page).click();
  await expect(choice(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await expectNoSidewaysScroll(page);
});

test("every page can be read in both: words stand out from what is behind them", async ({ page }) => {
  await freshOwner(page);
  await page.goto("/settings");
  for (const theme of ["Dark", "Light"]) {
    await choice(page, theme).click();
    const pairs = await page.evaluate(() => {
      const probe = document.createElement("i");
      document.body.append(probe);
      const rgb = (name: string) => {
        probe.style.color = `var(--${name})`;
        return getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number);
      };
      const light = (name: string) => {
        const [r, g, b] = rgb(name).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const contrast = (words: string, behind: string) => {
        const [a, b] = [light(words), light(behind)].sort((x, y) => y - x);
        return (a + 0.05) / (b + 0.05);
      };
      const all = [
        ...["bg", "panel", "raised"].flatMap((behind) => ["ink", "soft", "accent-text"].map((words) => [words, behind])),
        ["accent-ink", "accent"], ["accent-ink", "accent-hover"], ["meh-ink", "meh"], ["liked-ink", "liked"], ["loved-ink", "loved"], ["alert-ink", "alert-bg"],
      ];
      const result = all.map(([words, behind]) => [`${words} on ${behind}`, contrast(words, behind)] as const);
      probe.remove();
      return result;
    });
    for (const [name, contrast] of pairs) expect(contrast, `${theme}: ${name}`).toBeGreaterThanOrEqual(4.5);
  }
});
