import { expect, test } from "vitest";
import { rank } from "./ranking";
import { directorPointers, knownFactor, ratingFactor, shortlist, suggest, weights, type Candidate } from "./suggest";
import type { Sorted } from "./types";

const loved = (...ids: number[]): Sorted[] => ids.map((id) => ({ id, tap: "loved" }));
const liked = (...ids: number[]): Sorted[] => ids.map((id) => ({ id, tap: "liked" }));

const cand = (id: number, extra: Partial<Candidate> = {}): Candidate => ({
  id,
  originalLanguage: "en",
  releaseDate: "2020-01-01",
  adult: false,
  runtime: 100,
  directors: [],
  imdbRating: null,
  imdbVotes: null,
  tmdbRating: null,
  tmdbVotes: 0,
  ...extra,
});
const point = (from: number, to: number, strength = 1) => ({ from, to, strength });
const run = (over: Partial<Parameters<typeof suggest>[0]>) =>
  suggest({ ranked: rank(loved(1), []), pointers: [point(1, 10)], candidates: [cand(10)], exclude: new Set(), minRating: null, today: "2026-12-29", ...over });
const pick = (over: Partial<Parameters<typeof shortlist>[0]>, count = 10) =>
  shortlist({ ranked: rank(loved(1), []), pointers: [point(1, 10)], candidates: [cand(10)], exclude: new Set(), today: "2026-12-29", ...over }, count);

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

test("the rating factor", () => {
  expect(ratingFactor(8, 1_000_000)).toBeCloseTo(1.471, 3);
  expect(ratingFactor(null, null)).toBeCloseTo(0.667, 3);
  expect(ratingFactor(9.5, 5)).toBeCloseTo(0.667, 3);
});

test("the known factor", () => {
  expect(knownFactor(1_000_000)).toBe(1);
  expect(knownFactor(5_000_000)).toBe(1);
  expect(knownFactor(31_623)).toBeCloseTo(0.5, 3);
  expect(knownFactor(1_000)).toBe(0.1);
  expect(knownFactor(null)).toBe(0.1);
});

test("films that keep coming up go first", () => {
  const out = run({
    ranked: rank(loved(1, 2, 3), []),
    pointers: [point(1, 11), point(1, 10), point(2, 10), point(3, 10)],
    candidates: [cand(11), cand(10)],
  });
  expect(out.map((s) => s.id)).toEqual([10, 11]);
  expect(out[0].matches).toEqual([1, 2, 3]);
});

test("matches are listed best-ranked first", () => {
  const ranked = rank(loved(1, 2, 3), [{ a: 3, b: 1, winner: "a" }]);
  const out = run({ ranked, pointers: [1, 2, 3].map((from) => point(from, 10)) });
  expect(out[0].matches).toEqual([3, 2, 1]);
});

test("a well-rated film beats a poor one with twice the points", () => {
  const out = run({
    ranked: rank(loved(1, 2), []),
    pointers: [point(1, 10), point(2, 10), point(1, 11)],
    candidates: [cand(10, { imdbRating: 5, imdbVotes: 1_000_000 }), cand(11, { imdbRating: 8, imdbVotes: 1_000_000 })],
  });
  expect(out.map((s) => s.id)).toEqual([11, 10]);
  expect(out.find((s) => s.id === 10)!.points).toBe(4);
});

test("a well-known film beats an unknown one", () => {
  const out = run({
    pointers: [point(1, 10), point(1, 11)],
    candidates: [cand(10, { imdbRating: 7.5, imdbVotes: 5_000 }), cand(11, { imdbRating: 7.5, imdbVotes: 1_000_000 })],
  });
  expect(out.map((s) => s.id)).toEqual([11, 10]);
});

test("score is the points times both factors", () => {
  const out = run({ candidates: [cand(10, { imdbRating: 8, imdbVotes: 100_000 })] });
  expect(out[0].points).toBe(2);
  expect(out[0].score).toBeCloseTo(2 * ratingFactor(8, 100_000) * knownFactor(100_000), 10);
});

test("a liked film adds points but is not counted as a match", () => {
  const out = run({
    ranked: rank([...loved(1), ...liked(2)], []),
    pointers: [point(1, 10), point(2, 10)],
  });
  expect(out[0].matches).toEqual([1]);
  expect(out[0].points).toBe(2.25);
});

test("a director's other films get strength 2, split between co-directors", () => {
  const filmsBy = new Map([[1, [1, 2, 3]], [2, [2, 4]]]); // director -> films
  const key = (p: { from: number; to: number; strength: number }) => `${p.from}>${p.to}:${p.strength}`;
  expect(directorPointers(new Map([[1, [1]]]), filmsBy).map(key).sort()).toEqual(["1>2:2", "1>3:2"]);
  // film 2 has both directors: each gives 1, and it never points to itself
  expect(directorPointers(new Map([[2, [1, 2]]]), filmsBy).map(key).sort()).toEqual(["2>1:1", "2>3:1", "2>4:1"]);
});

test("co-directors who share films add up into one pointer", () => {
  const films = new Map([[1, [1, 2, 3]], [2, [1, 2, 4]]]);
  const out = directorPointers(new Map([[1, [1, 2]]]), films);
  expect(out).toHaveLength(3);
  expect(out.find((p) => p.to === 2)).toEqual({ from: 1, to: 2, strength: 2 }); // shared by both: 1 + 1
  expect(out.find((p) => p.to === 3)).toEqual({ from: 1, to: 3, strength: 1 });
  expect(out.find((p) => p.to === 4)).toEqual({ from: 1, to: 4, strength: 1 });
});

test("a film pointed to both ways adds both strengths but is one match", () => {
  const out = run({ pointers: [point(1, 10, 1), point(1, 10, 2)] });
  expect(out[0].points).toBe(6);
  expect(out[0].matches).toEqual([1]);
});

test("each extra film by the same director counts 0.7", () => {
  const same = { directors: [7] };
  const out = run({
    pointers: [point(1, 10), point(1, 11), point(1, 12), point(1, 13, 0.8)],
    candidates: [cand(10, same), cand(11, same), cand(12, same), cand(13, { directors: [8] })],
  });
  const s = out[0].score;
  expect(out.map((x) => x.id)).toEqual([10, 13, 11, 12]);
  expect(out.map((x) => x.score / s)).toEqual([1, 0.8, 0.7, 0.49].map((v) => expect.closeTo(v, 10)));
});

test("with several directors the highest count of listed films decides", () => {
  const out = run({
    pointers: [point(1, 10, 1), point(1, 11, 0.9), point(1, 12, 0.8)],
    candidates: [cand(10, { directors: [7] }), cand(11, { directors: [8] }), cand(12, { directors: [7, 8] })],
  });
  expect(out.map((x) => x.id)).toEqual([10, 11, 12]);
  expect(out[2].score / out[0].score).toBeCloseTo(0.8 * 0.7, 10);
});

test("scores never increase down the list", () => {
  const candidates = Array.from({ length: 40 }, (_, i) => cand(10 + i, { directors: [i % 4, (i % 3) + 10], imdbRating: 6 + (i % 7) / 2, imdbVotes: 50_000 * (1 + (i % 5)) }));
  const out = run({
    ranked: rank(loved(1, 2), []),
    pointers: candidates.flatMap((c, i) => [point(1, c.id, 1 + (i % 3)), point(2, c.id)]),
    candidates,
  });
  expect(out).toHaveLength(40);
  for (let i = 1; i < out.length; i++) expect(out[i].score).toBeLessThanOrEqual(out[i - 1].score);
});

test("films pointed to only by meh films or nothing are left out", () => {
  const ranked = rank([...loved(1), { id: 2, tap: "meh" }], []);
  expect(run({ ranked, pointers: [point(2, 10)] })).toEqual([]);
  expect(run({ ranked, pointers: [] })).toEqual([]);
  expect(run({ ranked, pointers: [point(1, 10, 0)] })).toEqual([]);
});

test("the shortlist uses TMDB's own numbers and ignores missing IMDb ones", () => {
  const candidates = [
    cand(10, { tmdbRating: 5, tmdbVotes: 40_000 }),
    cand(11, { tmdbRating: 8, tmdbVotes: 40_000 }),
    cand(12, { tmdbRating: 8, tmdbVotes: 100 }),
  ];
  const pointers = [10, 11, 12].map((to) => point(1, to));
  expect(pick({ candidates, pointers }, 1)).toEqual([11]);
  expect(pick({ candidates, pointers }, 3)).toEqual([11, 10, 12]);
});

test("the shortlist scales the votes for the rating factor as well as the known factor", () => {
  // 10: rating 6.0, 3,000 votes (90,000 scaled): 0.667 * 0.651 = 0.434 either way.
  // 11: rating 8.5, 1,000 votes (30,000 scaled): scaled 1.159 * 0.492 = 0.571, but with raw votes 0.693 * 0.492 = 0.341.
  const candidates = [cand(10, { tmdbRating: 6, tmdbVotes: 3_000 }), cand(11, { tmdbRating: 8.5, tmdbVotes: 1_000 })];
  const pointers = [10, 11].map((to) => point(1, to));
  expect(pick({ candidates, pointers }, 1)).toEqual([11]);
});

test("the shortlist has no minimum rating and no director rule, and keeps unknown lengths", () => {
  const candidates = [cand(10, { tmdbRating: 3, tmdbVotes: 50_000, directors: [7], runtime: null }), cand(11, { tmdbRating: 3, tmdbVotes: 50_000, directors: [7], runtime: 0 })];
  expect(pick({ candidates, pointers: [point(1, 10), point(1, 11)] })).toEqual([10, 11]);
});

test("the shortlist leaves out the same films", () => {
  const bad = [{ exclude: new Set([10]) }, { candidates: [cand(10, { adult: true })] }, { candidates: [cand(10, { originalLanguage: "hr" })] },
    { candidates: [cand(10, { releaseDate: "2099-01-01" })] }, { candidates: [cand(10, { releaseDate: null })] }, { candidates: [cand(10, { runtime: 59 })] }];
  for (const over of bad) expect(pick(over)).toEqual([]);
  expect(pick({ candidates: [cand(10, { runtime: 60 })] })).toEqual([10]);
});

test.each(["hr", "sr", "bs", "cnr", "sh", "sl", "mk", "sq", "bg", "ro", "el"])("leaves out %s films", (originalLanguage) => {
  expect(run({ candidates: [cand(10, { originalLanguage })] })).toEqual([]);
});

test("leaves out excluded, adult, unreleased, undated and short films", () => {
  expect(run({ exclude: new Set([10]) })).toEqual([]);
  expect(run({ candidates: [cand(10, { adult: true })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: "2026-12-30" })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: null })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { releaseDate: "2026-12-29" })] })).toHaveLength(1);
  expect(run({ candidates: [cand(10, { runtime: 59 })] })).toEqual([]);
  expect(run({ candidates: [cand(10, { runtime: 60 })] })).toHaveLength(1);
  expect(run({ candidates: [cand(10, { runtime: null })] })).toHaveLength(1);
  expect(run({ candidates: [cand(10, { runtime: 0 })] })).toHaveLength(1);
});

test("the minimum rating hides lower and unrated films", () => {
  const candidates = [cand(10, { imdbRating: 7.0, imdbVotes: 10 }), cand(11, { imdbRating: 6.9, imdbVotes: 10 }), cand(12)];
  const pointers = [10, 11, 12].map((to) => point(1, to));
  expect(run({ candidates, pointers, minRating: 7 }).map((s) => s.id)).toEqual([10]);
  expect(run({ candidates, pointers, minRating: null })).toHaveLength(3);
});
