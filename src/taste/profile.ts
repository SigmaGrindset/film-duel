import type { Ranked } from "./types";

export type Facts = { genres: string[]; year: number | null; directors: string[] };

const MIN_FILMS = 3;
const SHOWN_FROM = 30;
const WELL_ABOVE_FROM = 80;
const PER_KIND = 5;

type Group = { name: string; films: number; lift: number };

/** Groups of at least 3 films that rank clearly above the average, best first, at most 5. */
function above(groups: Map<string, number[]>, average: number): Group[] {
  return [...groups]
    .filter(([, scores]) => scores.length >= MIN_FILMS)
    .map(([name, scores]) => ({ name, films: scores.length, lift: scores.reduce((a, b) => a + b, 0) / scores.length - average }))
    .filter((g) => g.lift >= SHOWN_FROM)
    .sort((a, b) => b.lift - a.lift || b.films - a.films || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, PER_KIND);
}

/**
 * A few plain sentences about what the person ranks above their average: directors, then genres, then decades.
 * A group's lift is the mean score of its films minus the mean of all `ranked`; films without facts still count in that mean.
 */
export function profile(ranked: Ranked[], facts: Map<number, Facts>): string[] {
  if (ranked.length === 0) return [];
  const average = ranked.reduce((sum, f) => sum + f.score, 0) / ranked.length;

  const directors = new Map<string, number[]>();
  const genres = new Map<string, number[]>();
  const decades = new Map<string, number[]>();
  const put = (map: Map<string, number[]>, key: string, score: number) => map.set(key, [...(map.get(key) ?? []), score]);
  for (const film of ranked) {
    const known = facts.get(film.id);
    if (!known) continue;
    for (const name of new Set(known.directors)) put(directors, name, film.score);
    for (const name of new Set(known.genres)) put(genres, name, film.score);
    if (known.year !== null) put(decades, `${Math.floor(known.year / 10) * 10}s`, film.score);
  }

  const line = (subject: string, g: Group) =>
    `You rank ${subject} ${g.lift >= WELL_ABOVE_FROM ? "well above" : "above"} your average (${g.films} films)`;
  return [
    ...above(directors, average).map((g) => line(`${g.name}'s films`, g)),
    ...above(genres, average).map((g) => line(`${g.name} films`, g)),
    ...above(decades, average).map((g) => line(`films from the ${g.name}`, g)),
  ];
}
