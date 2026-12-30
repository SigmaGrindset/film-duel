import type { Ranked } from "./types";

export const DEFAULT_MIN_RATING = 7;
/** What the minimum rating can be set to: off (null) or one of these. The screen and the server share the list. */
export const MIN_RATING_CHOICES: readonly (number | null)[] = [null, 6, 6.5, 7, 7.5, 8];
export type Pointer = { from: number; to: number; strength: number }; // 1 for TMDB's recommendations, up to 2 for a shared director
export type Candidate = {
  id: number;
  originalLanguage: string;
  releaseDate: string | null;
  adult: boolean;
  runtime: number | null; // null or 0 means unknown
  directors: number[];
  imdbRating: number | null;
  imdbVotes: number | null;
  tmdbRating: number | null;
  tmdbVotes: number;
};
export type Suggestion = { id: number; matches: number[]; points: number; score: number }; // matches: best-ranked first
export type SuggestInput = {
  ranked: Ranked[];
  pointers: Pointer[];
  candidates: Candidate[];
  exclude: Set<number>;
  minRating: number | null;
  today: string; // YYYY-MM-DD
};

// Croatian, Serbian, Bosnian, Montenegrin, Serbo-Croatian, Slovenian, Macedonian, Albanian, Bulgarian, Romanian, Greek.
const BALKAN = new Set(["hr", "sr", "bs", "cnr", "sh", "sl", "mk", "sq", "bg", "ro", "el"]);
const LIKED_WEIGHT = 0.25;
const NEUTRAL = 7;
const NO_RATING = 6; // a film without a rating counts as a 6.0
const PULL_VOTES = 25_000;
const SHORT_MINUTES = 60;
const SAME_DIRECTOR = 0.7;
const TMDB_VOTE_SCALE = 30; // TMDB has far fewer votes than IMDb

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

/** 1.5 ** (rating - 7), with the rating pulled towards 6.0 as if 25,000 more people had voted 6.0. No rating counts as 6.0. */
export function ratingFactor(rating: number | null, votes: number | null): number {
  const pulled = rating === null || votes === null ? NO_RATING : (votes * rating + PULL_VOTES * NO_RATING) / (votes + PULL_VOTES);
  return 1.5 ** (pulled - NEUTRAL);
}

/** How well known a film is: 1 from a million votes, 0.5 at about 31,600, never below 0.1. */
export function knownFactor(votes: number | null): number {
  if (votes === null || votes <= 0) return 0.1;
  return Math.min(1, Math.max(0.1, Math.log10(votes / 1000) / 3));
}

/** Pointers from each film to the other films of its directors: 2 divided by the film's number of directors. */
export function directorPointers(directorsOf: Map<number, number[]>, filmsBy: Map<number, number[]>): Pointer[] {
  const strengths = new Map<number, Map<number, number>>(); // from -> to -> strength
  for (const [from, directors] of directorsOf) {
    const each = 2 / directors.length;
    const to = new Map<number, number>();
    for (const director of directors) {
      for (const film of new Set(filmsBy.get(director))) {
        if (film !== from) to.set(film, (to.get(film) ?? 0) + each);
      }
    }
    strengths.set(from, to);
  }
  return [...strengths].flatMap(([from, to]) => [...to].map(([id, strength]) => ({ from, to: id, strength })));
}

/** The best item first, by `before`. */
class Heap<T> {
  private items: T[] = [];
  constructor(private before: (x: T, y: T) => boolean) {}
  push(item: T) {
    const items = this.items;
    let i = items.push(item) - 1;
    while (i > 0 && this.before(items[i], items[(i - 1) >> 1])) {
      [items[i], items[(i - 1) >> 1]] = [items[(i - 1) >> 1], items[i]];
      i = (i - 1) >> 1;
    }
  }
  pop(): T | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length === 0 || last === undefined) return top;
    items[0] = last;
    for (let i = 0; ; ) {
      let best = i;
      for (const child of [2 * i + 1, 2 * i + 2]) if (child < items.length && this.before(items[child], items[best])) best = child;
      if (best === i) break;
      [items[i], items[best]] = [items[best], items[i]];
      i = best;
    }
    return top;
  }
}

type Scored = { id: number; matches: number[]; points: number; score: number; directors: number[] };

/** Points times `factors` for every candidate that survives `keep`, best first. Films nobody points to are left out. */
function scoreAll(input: Omit<SuggestInput, "minRating">, keep: (c: Candidate) => boolean, factors: (c: Candidate) => number): Scored[] {
  const { ranked, pointers, candidates, exclude, today } = input;
  const weight = weights(ranked);
  const position = new Map(ranked.map((f, i) => [f.id, i]));
  const favourite = new Set(ranked.filter((f) => f.favourite).map((f) => f.id));
  const pointedBy = new Map<number, Pointer[]>();
  for (const p of pointers) {
    if (!weight.has(p.from)) continue;
    const list = pointedBy.get(p.to);
    if (list) list.push(p);
    else pointedBy.set(p.to, [p]);
  }
  const scored: Scored[] = [];
  for (const c of candidates) {
    const from = pointedBy.get(c.id);
    if (!from || exclude.has(c.id) || c.adult || BALKAN.has(c.originalLanguage)) continue;
    if (c.releaseDate === null || c.releaseDate > today) continue;
    if (c.runtime !== null && c.runtime > 0 && c.runtime < SHORT_MINUTES) continue;
    if (!keep(c)) continue;
    const points = from.reduce((sum, p) => sum + p.strength * weight.get(p.from)!, 0);
    if (points === 0) continue;
    const matches = [...new Set(from.map((p) => p.from).filter((id) => favourite.has(id)))].sort((x, y) => position.get(x)! - position.get(y)!);
    scored.push({ id: c.id, matches, points, score: points * factors(c), directors: c.directors });
  }
  return scored.sort((x, y) => y.score - x.score || x.id - y.id);
}

/** The ids of the best `count` films by TMDB's own numbers, to look up in full before the real scoring. */
export function shortlist(input: Omit<SuggestInput, "minRating">, count: number): number[] {
  const tmdbFactors = (c: Candidate) => {
    const votes = c.tmdbVotes * TMDB_VOTE_SCALE;
    return ratingFactor(c.tmdbRating, votes) * knownFactor(votes);
  };
  return scoreAll(input, () => true, tmdbFactors)
    .slice(0, count)
    .map((s) => s.id);
}

/** Candidates ordered best first. `pointers` say which film points to which. */
export function suggest(input: SuggestInput): Suggestion[] {
  const { minRating } = input;
  const keep = (c: Candidate) => minRating === null || (c.imdbRating !== null && c.imdbRating >= minRating);
  const found = scoreAll(input, keep, (c) => ratingFactor(c.imdbRating, c.imdbVotes) * knownFactor(c.imdbVotes));
  // Build the list from the top. A film's score drops by 0.7 for each film already listed by its directors.
  // Films with the same directors drop together, so only the best of each group can be next. The count only
  // grows, so a head's last known score is an upper bound: take the top one and, if it has fallen, put it back.
  const groups = new Map<string, Scored[]>();
  for (const s of found) {
    const name = [...s.directors].sort((x, y) => x - y).join(",");
    const group = groups.get(name);
    if (group) group.push(s);
    else groups.set(name, [s]);
  }
  type Head = { key: number; id: number; group: Scored[]; at: number };
  const heap = new Heap<Head>((x, y) => x.key > y.key || (x.key === y.key && x.id < y.id));
  for (const group of groups.values()) heap.push({ key: group[0].score, id: group[0].id, group, at: 0 });
  const listed = new Map<number, number>(); // director -> films listed
  const out: Suggestion[] = [];
  for (let head = heap.pop(); head; head = heap.pop()) {
    const film = head.group[head.at];
    const score = film.score * SAME_DIRECTOR ** Math.max(0, ...film.directors.map((d) => listed.get(d) ?? 0));
    if (score < head.key) {
      heap.push({ ...head, key: score });
      continue;
    }
    for (const d of film.directors) listed.set(d, (listed.get(d) ?? 0) + 1);
    out.push({ id: film.id, matches: film.matches, points: film.points, score });
    const next = head.group[head.at + 1];
    if (next) heap.push({ key: next.score, id: next.id, group: head.group, at: head.at + 1 });
  }
  return out;
}
