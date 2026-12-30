import { expect, test } from "vitest";
import { nextPairs } from "./pairs";
import { rank } from "./ranking";
import type { Ranked, Sorted, Tap } from "./types";

/** A small seeded random function (mulberry32), so every run picks the same pairs. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const taps = (tap: Tap, from: number, count: number): Sorted[] => Array.from({ length: count }, (_, i) => ({ id: from + i, tap }));
const loved = (...ids: number[]) => ids.map((id) => ({ id, tap: "loved" as const }));
const key = ([a, b]: [number, number]) => (a < b ? `${a}-${b}` : `${b}-${a}`);

// Films 1-50 Loved, 51-150 Liked, 151-210 Meh.
const mixed = rank([...taps("loved", 1, 50), ...taps("liked", 51, 100), ...taps("meh", 151, 60)], []);
const tapOf = new Map(mixed.map((f) => [f.id, f.tap]));
const favouriteIds = new Set(mixed.filter((f) => f.favourite).map((f) => f.id));
const bothFavourites = ([a, b]: [number, number]) => favouriteIds.has(a) && favouriteIds.has(b);
const anyMeh = ([a, b]: [number, number]) => tapOf.get(a) === "meh" || tapOf.get(b) === "meh";

/** Asserts no pair meets again within 200 pairs of its last meeting, left and right order ignored. */
function expectNoRepeatWithin200(before: [number, number][], pairs: [number, number][]) {
  const all = [...before, ...pairs];
  for (let i = before.length; i < all.length; i++) {
    const window = new Set(all.slice(Math.max(0, i - 200), i).map(key));
    expect(window.has(key(all[i])), `pair ${i} repeats within 200`).toBe(false);
  }
}

test("about 70% favourites, 25% liked, few others", () => {
  const pairs = nextPairs(mixed, [], 2000, seeded(1));
  const share = (f: (p: [number, number]) => boolean) => pairs.filter(f).length / pairs.length;
  expect(share(bothFavourites)).toBeGreaterThan(0.65);
  expect(share(bothFavourites)).toBeLessThan(0.76);
  expect(share(anyMeh)).toBeLessThan(0.07);
});

test("no film meets itself and no pair repeats within 200", () => {
  const pairs = nextPairs(mixed, [], 1000, seeded(2));
  expect(pairs).toHaveLength(1000);
  for (const [a, b] of pairs) expect(a).not.toBe(b);
  expectNoRepeatWithin200([], pairs);
});

test("recent pairs count in either order, and the window slides over recent and new pairs together", () => {
  const small = rank(loved(1, 2, 3, 4), []);
  // 5 of the 6 possible pairs are recent, written the other way round. Only 3-4 is new.
  const recent: [number, number][] = [[2, 1], [3, 1], [4, 1], [3, 2], [4, 2]];
  const first = nextPairs(small, recent, 1, seeded(3));
  expect(key(first[0])).toBe("3-4");
  // 3-4 now counts as recent too, so every pair has met and the one that met longest ago comes next.
  expect(nextPairs(small, recent, 2, seeded(4)).map(key)).toEqual(["3-4", "1-2"]);
});

test("a long recent list only counts its last 200 pairs", () => {
  const small = rank(loved(1, 2, 3), []);
  // 1-2 met first, then 250 meetings of 2-3, so only 2-3 is in the last 200.
  const recent: [number, number][] = [[1, 2], ...Array.from({ length: 250 }, (): [number, number] => [3, 2])];
  const pairs = nextPairs(small, recent, 2, seeded(5));
  expect(pairs.map(key).sort()).toEqual(["1-2", "1-3"]);
});

test("films with few duels come up more", () => {
  const films = rank([...loved(1, 2, 3, 4, 5), ...taps("loved", 6, 45)], []).map((f) => ({ ...f, duels: f.id <= 5 ? 0 : 30 }));
  const pairs = nextPairs(films, [], 100, seeded(6));
  const fresh = pairs.filter(([a, b]) => a <= 5 || b <= 5).length;
  expect(fresh).toBeGreaterThan(33);
});

test("equal duel counts do not always pick the same first films", () => {
  const seen = new Set<number>();
  for (let s = 1; s <= 30; s++) for (const [a, b] of nextPairs(mixed, [], 1, seeded(s))) { seen.add(a); seen.add(b); }
  expect(seen.size).toBeGreaterThan(20);
});

test("opponents are close in score", () => {
  const films: Ranked[] = Array.from({ length: 50 }, (_, i) => ({ id: i + 1, tap: "loved", score: 1500 + i * 10, duels: 0, favourite: true }));
  const score = new Map(films.map((f) => [f.id, f.score]));
  const gap = ([a, b]: [number, number]) => Math.abs(score.get(a)! - score.get(b)!);
  const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const chosen = nextPairs(films, [], 100, seeded(7));
  const random = seeded(8);
  const randomGaps = Array.from({ length: 1000 }, () => {
    const a = Math.floor(random() * 50) + 1;
    const b = ((a + Math.floor(random() * 49)) % 50) + 1;
    return gap([a, b]);
  });
  expect(mean(chosen.map(gap))).toBeLessThan(mean(randomGaps) / 2);
});

test("works when everything is loved", () => expect(nextPairs(rank(loved(1, 2, 3), []), [], 5, seeded(1))).toHaveLength(5));

test.each([
  ["everything Loved", rank(taps("loved", 1, 30), [])],
  ["everything Meh", rank(taps("meh", 1, 30), [])],
  ["nothing Liked", rank([...taps("loved", 1, 20), ...taps("meh", 21, 20)], [])],
  ["everything Liked", rank(taps("liked", 1, 30), [])],
])("%s still gives full lists of pairs", (_, films) => {
  for (const count of [10, 100]) {
    const pairs = nextPairs(films, [], count, seeded(9));
    expect(pairs).toHaveLength(count);
    for (const [a, b] of pairs) expect(a).not.toBe(b);
  }
  expectNoRepeatWithin200([], nextPairs(films, [], 300, seeded(10)));
});

test("two films can repeat, one film cannot duel", () => {
  expect(nextPairs(rank(loved(1, 2), []), [], 3, seeded(1)).map(key)).toEqual(["1-2", "1-2", "1-2"]);
  expect(nextPairs(rank(loved(1), []), [], 3, seeded(1))).toEqual([]);
  expect(nextPairs([], [], 3, seeded(1))).toEqual([]);
});

test("when every pair is recent the pair that met longest ago comes first", () => {
  const films = rank(loved(1, 2, 3), []);
  const recent: [number, number][] = [[1, 3], [2, 3], [1, 2]];
  expect(key(nextPairs(films, recent, 1, seeded(1))[0])).toBe("1-3");
  expect(nextPairs(films, recent, 3, seeded(1)).map(key)).toEqual(["1-3", "2-3", "1-2"]);
});

test("3 favourites and 100 Liked films give Liked duels, not repeats and not Meh films", () => {
  const films = rank([...taps("loved", 1, 3), ...taps("liked", 4, 100), ...taps("meh", 104, 60)], []);
  const meh = (id: number) => id >= 104;
  const pairs = nextPairs(films, [], 300, seeded(11));
  expectNoRepeatWithin200([], pairs);
  // The 3 favourites make 3 pairs, and each may come back only after 200 pairs: at most 6 in 300.
  expect(pairs.filter(([a, b]) => a <= 3 && b <= 3).length).toBeLessThanOrEqual(6);
  expect(pairs.filter(([a, b]) => meh(a) || meh(b)).length / pairs.length).toBeLessThan(0.08);
  expect(pairs.filter(([a, b]) => (a > 3 && a < 104) || (b > 3 && b < 104)).length).toBeGreaterThan(270);
});

test("a Liked film's opponent is never Meh, even when a Meh film is closer in score", () => {
  const film = (id: number, tap: Tap, score: number): Ranked => ({ id, tap, score, duels: 0, favourite: false });
  const films = [film(1, "liked", 1500), film(2, "liked", 1400), ...Array.from({ length: 10 }, (_, i) => film(10 + i, "meh", 1500 + i))];
  let withMeh = 0;
  for (let s = 1; s <= 200; s++) {
    const [[a, b]] = nextPairs(films, [], 1, seeded(s));
    if (a >= 10 || b >= 10) withMeh++;
  }
  // Only the 5% "any two" roll may bring in a Meh film.
  expect(withMeh / 200).toBeLessThan(0.12);
});

test("pairs chosen in this call count as duels, so more films come up", () => {
  const films = rank(taps("loved", 1, 40), []);
  const distinct = Array.from({ length: 50 }, (_, s) => new Set(nextPairs(films, [], 10, seeded(s + 1)).flat()).size);
  const mean = distinct.reduce((sum, n) => sum + n, 0) / distinct.length;
  expect(mean).toBeGreaterThan(17); // about 17.6 with the count, 15.9 without
});

test("left and right are swapped at random", () => {
  const films = rank([...loved(1, 2, 3, 4, 5), ...taps("loved", 6, 45)], []).map((f) => ({ ...f, duels: f.id <= 5 ? 0 : 30 }));
  // Films 1-5 are always the first pick, so without a swap they would always be on the left.
  const pairs = nextPairs(films, [], 100, seeded(17)).filter(([a, b]) => (a <= 5) !== (b <= 5));
  const onLeft = pairs.filter(([a]) => a <= 5).length / pairs.length;
  expect(onLeft).toBeGreaterThan(0.3);
  expect(onLeft).toBeLessThan(0.7);
});

test("the inputs are not changed", () => {
  const films = structuredClone(mixed);
  const recent: [number, number][] = [[1, 2], [3, 4]];
  for (const f of films) Object.freeze(f);
  for (const p of recent) Object.freeze(p);
  Object.freeze(films);
  Object.freeze(recent);
  nextPairs(films, recent, 50, seeded(12));
  expect(films).toEqual(mixed);
  expect(recent).toEqual([[1, 2], [3, 4]]);
});

test("the same random function gives the same pairs", () =>
  expect(nextPairs(mixed, [], 20, seeded(13))).toEqual(nextPairs(mixed, [], 20, seeded(13))));

test("10 pairs from 1,000 films take well under 50 ms", () => {
  const films = rank([...taps("loved", 1, 300), ...taps("liked", 301, 400), ...taps("meh", 701, 300)], []);
  const recent = nextPairs(films, [], 200, seeded(14));
  nextPairs(films, recent, 10, seeded(15)); // warm up
  const start = performance.now();
  nextPairs(films, recent, 10, seeded(16));
  expect(performance.now() - start).toBeLessThan(50);
});
