import { expect, test } from "vitest";
import { rank } from "./ranking";
import { nudge, suggest, weights, type Candidate } from "./suggest";
import type { Sorted } from "./types";

const loved = (...ids: number[]): Sorted[] => ids.map((id) => ({ id, tap: "loved" }));
const liked = (...ids: number[]): Sorted[] => ids.map((id) => ({ id, tap: "liked" }));

const cand = (id: number, extra: Partial<Candidate> = {}): Candidate => ({
  id,
  originalLanguage: "en",
  releaseDate: "2020-01-01",
  adult: false,
  imdbRating: null,
  imdbVotes: null,
  ...extra,
});
const run = (over: Partial<Parameters<typeof suggest>[0]>) =>
  suggest({ ranked: rank(loved(1), []), pointers: [{ from: 1, to: 10 }], candidates: [cand(10)], exclude: new Set(), minRating: null, today: "2026-12-29", ...over });

test("equal scores weigh the same", () => expect([...weights(rank(loved(1, 2, 3), [])).values()]).toEqual([2, 2, 2]));

test("favourites weigh 3 down to 1, liked 0.25, meh nothing", () => {
  const ranked = rank([...loved(1, 2, 3), ...liked(4), { id: 5, tap: "meh" }], [
    { a: 1, b: 2, winner: "a" },
    { a: 2, b: 3, winner: "a" },
    { a: 1, b: 3, winner: "a" },
  ]);
  const w = weights(ranked);
  expect([w.get(1), w.get(2), w.get(3)]).toEqual([3, 2, 1]);
  expect(w.get(4)).toBe(0.25);
  expect(w.has(5)).toBe(false);
});

test("a lone favourite weighs 2", () => expect(weights(rank(loved(1), [])).get(1)).toBe(2));

test("the rating nudge", () => {
  expect(nudge(null, null)).toBe(1);
  expect(nudge(9, 2_000_000)).toBeCloseTo(1.2, 2);
  expect(nudge(3, 1_000_000)).toBe(0.8);
  expect(nudge(9.5, 5)).toBeCloseTo(1, 2);
});

test("films that keep coming up go first", () => {
  const out = run({
    ranked: rank(loved(1, 2, 3), []),
    pointers: [
      { from: 1, to: 11 },
      { from: 1, to: 10 },
      { from: 2, to: 10 },
      { from: 3, to: 10 },
    ],
    candidates: [cand(11), cand(10)],
  });
  expect(out.map((s) => s.id)).toEqual([10, 11]);
  expect(out[0].matches).toEqual([1, 2, 3]);
});

test("matches are listed best-ranked first", () => {
  const ranked = rank(loved(1, 2, 3), [{ a: 3, b: 1, winner: "a" }]);
  const out = run({ ranked, pointers: [1, 2, 3].map((from) => ({ from, to: 10 })) });
  expect(out[0].matches).toEqual([3, 2, 1]);
});

test("twice the points always beats a better rating", () => {
  const out = run({
    ranked: rank(loved(1, 2), []),
    pointers: [
      { from: 1, to: 10 },
      { from: 2, to: 10 },
      { from: 1, to: 11 },
    ],
    candidates: [cand(10, { imdbRating: 3, imdbVotes: 1_000_000 }), cand(11, { imdbRating: 9.5, imdbVotes: 1_000_000 })],
  });
  expect(out.map((s) => s.id)).toEqual([10, 11]);
});

test("a liked film adds points but is not counted as a match", () => {
  const out = run({
    ranked: rank([...loved(1), ...liked(2)], []),
    pointers: [
      { from: 1, to: 10 },
      { from: 2, to: 10 },
    ],
  });
  expect(out[0].matches).toEqual([1]);
  expect(out[0].points).toBe(2.25);
  expect(out[0].score).toBe(2.25);
});

test("score is the points times the nudge", () => {
  const out = run({ candidates: [cand(10, { imdbRating: 9, imdbVotes: 2_000_000 })] });
  expect(out[0].points).toBe(2);
  expect(out[0].score).toBeCloseTo(2 * nudge(9, 2_000_000), 10);
});

test("films pointed to only by meh films or nothing are left out", () => {
  const ranked = rank([...loved(1), { id: 2, tap: "meh" }], []);
  expect(run({ ranked, pointers: [{ from: 2, to: 10 }] })).toEqual([]);
  expect(run({ ranked, pointers: [] })).toEqual([]);
});

test.each(["hr", "sr", "bs", "cnr", "sh", "sl", "mk", "sq", "bg", "ro", "el"])("leaves out %s films", (originalLanguage) => {
  expect(run({ candidates: [cand(10, { originalLanguage })] })).toEqual([]);
});

test("leaves out excluded, adult, unreleased and undated films", () => {
  expect(run({ exclude: new Set([10]) })).toEqual([]);
  expect(run({ candidates: [cand(10, { adult: true })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: "2026-12-30" })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: null })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: "2026-12-29" })] })).toHaveLength(1);
});

test("the minimum rating hides lower and unrated films", () => {
  const candidates = [cand(10, { imdbRating: 7.0, imdbVotes: 10 }), cand(11, { imdbRating: 6.9, imdbVotes: 10 }), cand(12)];
  const pointers = [10, 11, 12].map((to) => ({ from: 1, to }));
  expect(run({ candidates, pointers, minRating: 7 }).map((s) => s.id)).toEqual([10]);
  expect(run({ candidates, pointers, minRating: null })).toHaveLength(3);
});
