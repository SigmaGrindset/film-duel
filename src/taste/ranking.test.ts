import { expect, test } from "vitest";
import { rank } from "./ranking";
import type { Duel, Ranked } from "./types";

const loved = (...ids: number[]) => ids.map((id) => ({ id, tap: "loved" as const }));
const liked = (...ids: number[]) => ids.map((id) => ({ id, tap: "liked" as const }));
const scoreOf = (r: Ranked[], id: number) => r.find((f) => f.id === id)!.score;

test("taps set the starting score", () =>
  expect(rank([{ id: 1, tap: "meh" }, ...liked(2), ...loved(3)], []).map((f) => [f.id, f.score])).toEqual([
    [3, 1600],
    [2, 1400],
    [1, 1200],
  ]));

test("a win moves both films by the same amount", () => {
  const r = rank(loved(1, 2), [{ a: 1, b: 2, winner: "a" }]);
  expect([scoreOf(r, 1), scoreOf(r, 2)]).toEqual([1624, 1576]);
});

test("can't decide pulls films together", () => {
  const r = rank([...loved(1), ...liked(2)], [{ a: 1, b: 2, winner: "draw" }]);
  expect(scoreOf(r, 1)).toBeCloseTo(1587.53, 1);
  expect(scoreOf(r, 2)).toBeCloseTo(1412.47, 1);
});

test("a film's changes shrink after 10 duels", () => {
  const draws: Duel[] = Array.from({ length: 10 }, () => ({ a: 1, b: 2, winner: "draw" }));
  const r = rank(loved(1, 2), [...draws, { a: 1, b: 2, winner: "a" }]);
  expect([scoreOf(r, 1), scoreOf(r, 2)]).toEqual([1612, 1588]);
  expect(r.find((f) => f.id === 1)!.duels).toBe(11);
});

test("step size is per film", () => {
  // Film 3 has had 10 duels and film 1 none, so when 1 beats 3, film 1 moves by 48 * 0.5 and film 3 by 24 * 0.5.
  const draws: Duel[] = Array.from({ length: 10 }, () => ({ a: 3, b: 2, winner: "draw" }));
  const r = rank(loved(1, 2, 3), [...draws, { a: 1, b: 3, winner: "a" }]);
  expect([scoreOf(r, 1), scoreOf(r, 3)]).toEqual([1624, 1588]);
});

test("duels with a film that is no longer ranked are ignored", () => {
  expect(scoreOf(rank(loved(1), [{ a: 1, b: 2, winner: "b" }]), 1)).toBe(1600);
  expect(rank(loved(1), [{ a: 1, b: 2, winner: "b" }])[0].duels).toBe(0);
});

test("a loved film stays a favourite after losing to other loved films", () => {
  const duels = Array.from({ length: 12 }, (_, i) => ({ a: 1, b: 2 + (i % 4), winner: "b" as const }));
  const r = rank([...loved(1, 2, 3, 4, 5), ...liked(6, 7, 8)], duels);
  expect(scoreOf(r, 1)).toBeLessThan(1500);
  expect(r.find((f) => f.id === 1)!.favourite).toBe(true);
});

test("a loved film that falls below the middle liked film is not a favourite", () => {
  const duels = Array.from({ length: 12 }, () => ({ a: 1, b: 2, winner: "b" as const }));
  const r = rank([...loved(1), ...liked(2, 3, 4)], duels);
  expect(scoreOf(r, 1)).toBeLessThan(1400);
  expect(r.find((f) => f.id === 1)!.favourite).toBe(false);
});

test("a liked film that beats loved films becomes a favourite", () => {
  const duels = [1, 2, 3, 4, 5].flatMap((b) => [
    { a: 9, b, winner: "a" as const },
    { a: 9, b, winner: "a" as const },
  ]);
  const r = rank([...loved(1, 2, 3, 4, 5), ...liked(6, 7, 8, 9)], duels);
  expect(r.find((f) => f.id === 9)!.favourite).toBe(true);
  expect(r.find((f) => f.id === 6)!.favourite).toBe(false);
});

test("all loved: every film is a favourite", () => expect(rank(loved(1, 2, 3), []).every((f) => f.favourite)).toBe(true));

test("meh is never a favourite", () => {
  const duels = Array.from({ length: 20 }, (_, i) => ({ a: 1, b: 2 + (i % 3), winner: "a" as const }));
  const r = rank([{ id: 1, tap: "meh" }, ...loved(2, 3, 4)], duels);
  expect(scoreOf(r, 1)).toBeGreaterThan(1600);
  expect(r.find((f) => f.id === 1)!.favourite).toBe(false);
});

test("ties in score are ordered by id", () => expect(rank(loved(3, 1, 2), []).map((f) => f.id)).toEqual([1, 2, 3]));
