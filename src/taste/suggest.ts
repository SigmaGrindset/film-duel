import type { Ranked } from "./types";

export type Candidate = {
  id: number;
  originalLanguage: string;
  releaseDate: string | null;
  adult: boolean;
  imdbRating: number | null;
  imdbVotes: number | null;
};
export type Suggestion = { id: number; matches: number[]; points: number; score: number }; // matches: best-ranked first

// Croatian, Serbian, Bosnian, Montenegrin, Serbo-Croatian, Slovenian, Macedonian, Albanian, Bulgarian, Romanian, Greek.
const BALKAN = new Set(["hr", "sr", "bs", "cnr", "sh", "sl", "mk", "sq", "bg", "ro", "el"]);
const LIKED_WEIGHT = 0.25;
const NEUTRAL = 7;
const PULL_VOTES = 5000;

/** What each film's recommendations are worth: favourites 1 (lowest score) to 3 (highest), other liked films 0.25, meh films nothing. */
export function weights(ranked: Ranked[]): Map<number, number> {
  const favourites = ranked.filter((f) => f.favourite);
  const result = new Map<number, number>();
  for (const f of ranked) {
    if (f.favourite) {
      const below = favourites.filter((o) => o.score < f.score).length;
      const tied = favourites.filter((o) => o.score === f.score && o !== f).length;
      result.set(f.id, favourites.length === 1 ? 2 : 1 + (2 * (below + tied / 2)) / (favourites.length - 1));
    } else if (f.tap === "liked") {
      result.set(f.id, LIKED_WEIGHT);
    }
  }
  return result;
}

/** 0.8 to 1.2 from the IMDb rating, where 7.0 is neutral. Ratings with few votes are pulled towards 7.0. */
export function nudge(rating: number | null, votes: number | null): number {
  if (rating === null || votes === null) return 1;
  const pulled = (votes * rating + PULL_VOTES * NEUTRAL) / (votes + PULL_VOTES);
  return Math.min(1.2, Math.max(0.8, 1 + 0.1 * (pulled - NEUTRAL)));
}

/** Candidates ordered best first. `pointers` say which film recommends which. `today` is YYYY-MM-DD. */
export function suggest(input: {
  ranked: Ranked[];
  pointers: { from: number; to: number }[];
  candidates: Candidate[];
  exclude: Set<number>;
  minRating: number | null;
  today: string;
}): Suggestion[] {
  const { ranked, pointers, candidates, exclude, minRating, today } = input;
  const weight = weights(ranked);
  const position = new Map(ranked.map((f, i) => [f.id, i]));
  const favourite = new Set(ranked.filter((f) => f.favourite).map((f) => f.id));
  const pointedBy = new Map<number, Set<number>>();
  for (const { from, to } of pointers) {
    if (!weight.has(from)) continue;
    pointedBy.set(to, (pointedBy.get(to) ?? new Set()).add(from));
  }
  const suggestions: Suggestion[] = [];
  for (const c of candidates) {
    const from = pointedBy.get(c.id);
    if (!from || exclude.has(c.id) || c.adult || BALKAN.has(c.originalLanguage)) continue;
    if (c.releaseDate === null || c.releaseDate > today) continue;
    if (minRating !== null && (c.imdbRating === null || c.imdbRating < minRating)) continue;
    const points = [...from].reduce((sum, id) => sum + weight.get(id)!, 0);
    if (points === 0) continue;
    const matches = [...from].filter((id) => favourite.has(id)).sort((x, y) => position.get(x)! - position.get(y)!);
    suggestions.push({ id: c.id, matches, points, score: points * nudge(c.imdbRating, c.imdbVotes) });
  }
  return suggestions.sort((x, y) => y.score - x.score || x.id - y.id);
}
