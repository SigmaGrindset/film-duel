import { expect, test } from "vitest";
import { profile } from "./profile";
import type { Ranked } from "./types";

type Facts = { genres: string[]; year: number | null; directors: string[] };
const none: Facts = { genres: [], year: null, directors: [] };

/** Films 1..n with these scores; `facts` for the ones that have any. */
function setup(scores: number[], facts: Record<number, Partial<Facts>> = {}) {
  const ranked: Ranked[] = scores.map((score, i) => ({ id: i + 1, tap: "liked", score, duels: 0, favourite: false }));
  return { ranked, facts: new Map(Object.entries(facts).map(([id, f]) => [Number(id), { ...none, ...f }])) };
}
const by = (name: string): Partial<Facts> => ({ directors: [name] });

/** 6 films at `top` by "Ann" and 6 at `rest`: the average is (top + rest) / 2, so Ann's lift is (top - rest) / 2. */
function annWith(lift: number, count = 6) {
  const scores = [...Array(count).fill(1500 + lift), ...Array(count).fill(1500 - lift)];
  const facts = Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, by("Ann")]));
  const s = setup(scores, facts);
  return profile(s.ranked, s.facts);
}

test("nothing sorted gives no lines", () => expect(profile([], new Map())).toEqual([]));

test("names groups ranked well above average", () => {
  const s = setup([...Array(5).fill(1600), ...Array(20).fill(1200)], Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, by("Denis Villeneuve")])));
  expect(profile(s.ranked, s.facts)).toContain("You rank Denis Villeneuve's films well above your average (5 films)");
});

test("wording for genres and decades", () => {
  const facts: Record<number, Partial<Facts>> = {};
  for (let id = 1; id <= 4; id++) facts[id] = { genres: ["Thriller"] };
  for (let id = 5; id <= 10; id++) facts[id] = { year: 1990 + (id % 10) };
  const s = setup([...Array(10).fill(1700), ...Array(20).fill(1200)], facts);
  const lines = profile(s.ranked, s.facts);
  expect(lines).toContain("You rank Thriller films well above your average (4 films)");
  expect(lines).toContain("You rank films from the 1990s well above your average (6 films)");
});

test("'above' is the wording for lifts from 30 to under 80", () => {
  const s = setup([...Array(6).fill(1560), ...Array(6).fill(1440)], Object.fromEntries([1, 2, 3, 4, 5, 6].map((id) => [id, { year: 1995 }])));
  expect(profile(s.ranked, s.facts)).toEqual(["You rank films from the 1990s above your average (6 films)"]);
});

test("a lift of exactly 30 is shown, just under is not", () => {
  expect(annWith(30)).toEqual(["You rank Ann's films above your average (6 films)"]);
  expect(annWith(29.9)).toEqual([]);
});

test("a lift of exactly 80 is well above, just under is above", () => {
  expect(annWith(80)).toEqual(["You rank Ann's films well above your average (6 films)"]);
  expect(annWith(79.9)).toEqual(["You rank Ann's films above your average (6 films)"]);
});

test("groups under 3 films are left out, 3 are enough", () => {
  const two = setup([1700, 1700, ...Array(10).fill(1200)], { 1: by("Ann"), 2: by("Ann") });
  expect(profile(two.ranked, two.facts)).toEqual([]);
  const three = setup([1700, 1700, 1700, ...Array(10).fill(1200)], { 1: by("Ann"), 2: by("Ann"), 3: by("Ann") });
  expect(profile(three.ranked, three.facts)).toEqual(["You rank Ann's films well above your average (3 films)"]);
});

test("at most 5 per kind, best lift first, and directors, then genres, then decades", () => {
  const facts: Record<number, Partial<Facts>> = {};
  const scores: number[] = [];
  // 7 directors with 3 films each, the later ones better; all films also share one genre and one decade.
  for (let d = 0; d < 7; d++) {
    for (let k = 0; k < 3; k++) {
      scores.push(1600 + d * 10);
      facts[scores.length] = { directors: [`Dir ${d}`], genres: ["Drama"], year: 2005 };
    }
  }
  scores.push(...Array(30).fill(1000));
  const s = setup(scores, facts);
  const lines = profile(s.ranked, s.facts);
  const directors = lines.filter((l) => l.includes("'s films"));
  expect(directors).toEqual([6, 5, 4, 3, 2].map((d) => `You rank Dir ${d}'s films well above your average (3 films)`));
  expect(lines.slice(0, 5)).toEqual(directors);
  expect(lines.slice(5)).toEqual([
    "You rank Drama films well above your average (21 films)",
    "You rank films from the 2000s well above your average (21 films)",
  ]);
});

test("equal lifts: more films first, then by name", () => {
  const facts: Record<number, Partial<Facts>> = {
    1: by("Zed"), 2: by("Zed"), 3: by("Zed"),
    4: by("Bo"), 5: by("Bo"), 6: by("Bo"),
    7: by("Cy"), 8: by("Cy"), 9: by("Cy"), 10: by("Cy"),
  };
  const s = setup([...Array(10).fill(1600), ...Array(10).fill(1400)], facts);
  const lines = profile(s.ranked, s.facts);
  expect(lines.map((l) => l.split("'s")[0].replace("You rank ", ""))).toEqual(["Cy", "Bo", "Zed"]);
});

test("a film with two directors or three genres counts in each", () => {
  const s = setup([1700, 1700, 1700, ...Array(10).fill(1200)], {
    1: { directors: ["Ann", "Bob"], genres: ["Drama", "War", "Epic"] },
    2: { directors: ["Ann", "Bob"], genres: ["Drama", "War", "Epic"] },
    3: { directors: ["Ann", "Bob"], genres: ["Drama", "War", "Epic"] },
  });
  expect(profile(s.ranked, s.facts)).toHaveLength(5);
});

test("films without facts, year, genres or directors still count in the average", () => {
  // Average is 1500 only with all 6 films counted; Ann's 3 films at 1580 then lift by 80.
  const s = setup([1580, 1580, 1580, 1420, 1420, 1420], { 1: by("Ann"), 2: by("Ann"), 3: by("Ann"), 4: { year: null }, 5: {} });
  expect(profile(s.ranked, s.facts)).toEqual(["You rank Ann's films well above your average (3 films)"]);
});

test("below-average groups are not named", () => {
  const s = setup([1200, 1200, 1200, ...Array(9).fill(1600)], { 1: by("Ann"), 2: by("Ann"), 3: by("Ann") });
  expect(profile(s.ranked, s.facts)).toEqual([]);
});
