import { DEFAULT_MIN_RATING, directorPointers, shortlist, suggest, type Candidate, type Pointer } from "@/taste/suggest";
import { premise } from "@/taste/premise";
import type { Card, Ranked } from "@/taste/types";
import { getPool } from "./db";
import { loadRanked } from "./library";

export const MIN_LOVED = 5;
const SHORTLIST = 200;
const MAX_CARDS = 100;
const FRESH_DAYS = 30;

/** The next thing to fetch. "details" and the others carry the TMDB ids to ask for. */
export type Step = { kind: "details" | "recommendations" | "directors"; ids: number[] } | { kind: "ratings" };

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- rows straight from SQL

type Stored = {
  ranked: Ranked[];
  loved: number;
  step: Step | null;
  /** Ready for `suggest`. Empty until the favourites' lists are stored. */
  input: { pointers: Pointer[]; candidates: Candidate[]; exclude: Set<number> } | null;
};

const rowsOf = async (sql: string, params: unknown[]): Promise<Row[]> => (await getPool().query(sql, params)).rows;
const stale = (column: string) => `(${column} is null or ${column} < now() - interval '${FRESH_DAYS} days')`;
const sortedIds = (ids: Iterable<number>) => [...ids].sort((a, b) => a - b);
const add = <K, V>(map: Map<K, V[]>, key: K, value: V) => map.set(key, [...(map.get(key) ?? []), value]);

/** A film row as `suggest` wants it. Without `directors` the lengths and IMDb numbers are left out, for the shortlist. */
export const candidate = (r: Row, directors?: number[]): Candidate => ({
  id: r.id, originalLanguage: r.original_language, releaseDate: r.release_date, adult: r.adult,
  // Lengths and IMDb numbers are left out of the shortlist: it picks by TMDB's numbers, and the 200 must not change once details come in.
  runtime: directors ? r.runtime : null, directors: directors ?? [], imdbRating: directors ? r.imdb_rating : null,
  imdbVotes: directors ? r.imdb_votes : null, tmdbRating: r.tmdb_rating, tmdbVotes: r.tmdb_votes,
});

/** The pointers from these films: TMDB's recommendations (1), and a shared director's other films (up to 2). */
export async function pointersFrom(favourites: number[]): Promise<Pointer[]> {
  const [recs, credits, filmsOf] = await Promise.all([
    rowsOf("select from_film, to_film from recommendations where from_film = any($1)", [favourites]),
    rowsOf("select film_id, director_id from directed where film_id = any($1)", [favourites]),
    rowsOf(
      "select director_id, film_id from directed where director_id in (select director_id from directed where film_id = any($1))",
      [favourites],
    ),
  ]);
  const pointers: Pointer[] = recs.map((r) => ({ from: r.from_film, to: r.to_film, strength: 1 }));
  const directorsOf = new Map<number, number[]>();
  for (const r of credits) add(directorsOf, r.film_id, r.director_id);
  const filmsBy = new Map<number, number[]>();
  for (const r of filmsOf) add(filmsBy, r.director_id, r.film_id);
  pointers.push(...directorPointers(directorsOf, filmsBy));
  return pointers;
}

/**
 * Everything stored that the suggestions need, and the one next thing missing. `fillIn` and `loadSuggestions` both
 * read it from here, so they can never disagree about whether something is missing.
 */
async function read(email: string): Promise<Stored> {
  const ranked = await loadRanked(email);
  const loved = ranked.filter((f) => f.tap === "loved").length;
  if (loved < MIN_LOVED) return { ranked, loved, step: null, input: null };

  const favourites = ranked.filter((f) => f.tap !== "meh").map((f) => f.id); // Loved and Liked
  const [films, directors, seen, ratingsMissing, pointers] = await Promise.all([
    rowsOf(`select id, detailed_at is null as "noDetails", ${stale("recommended_at")} as old from films where id = any($1)`, [favourites]),
    rowsOf(
      `select id, ${stale("films_at")} as old from directors
       where id in (select director_id from directed where film_id = any($1))`,
      [favourites],
    ),
    rowsOf("select film_id from library where owner_email = $1 and state <> 'none'", [email]),
    rowsOf("select exists (select 1 from films where imdb_id is not null and rating_checked_at is null) as missing", []),
    pointersFrom(favourites),
  ]);

  const exclude = new Set<number>(seen.map((r) => r.film_id));
  const pointedTo = sortedIds(new Set(pointers.map((p) => p.to).filter((id) => !exclude.has(id))));
  const rows = await rowsOf(
    `select id, original_language, release_date, adult, runtime, imdb_rating, imdb_votes, tmdb_rating, tmdb_votes, detailed_at is not null as detailed
     from films where id = any($1)`,
    [pointedTo],
  );
  const today = new Date().toISOString().slice(0, 10);
  const best = new Set(shortlist({ ranked, pointers, candidates: rows.map((r) => candidate(r)), exclude, today }, SHORTLIST));
  const shortlisted = rows.filter((r) => best.has(r.id));
  const detailed = shortlisted.filter((r) => r.detailed);
  const directorsByFilm = new Map<number, number[]>();
  for (const r of await rowsOf("select film_id, director_id from directed where film_id = any($1)", [detailed.map((r) => r.id)])) {
    add(directorsByFilm, r.film_id, r.director_id);
  }

  const ids = (list: Row[]) => sortedIds(list.map((r) => r.id));
  const missing = (kind: "details" | "recommendations" | "directors", list: number[]): Step | null => (list.length > 0 ? { kind, ids: list } : null);
  const step =
    missing("details", ids(films.filter((f) => f.noDetails))) ??
    missing("recommendations", ids(films.filter((f) => f.old))) ??
    missing("directors", ids(directors.filter((d) => d.old))) ??
    missing("details", ids(shortlisted.filter((r) => !r.detailed))) ??
    (ratingsMissing[0].missing ? { kind: "ratings" as const } : null);

  return {
    ranked, loved, step,
    input: { pointers, exclude, candidates: detailed.map((r) => candidate(r, directorsByFilm.get(r.id) ?? [])) },
  };
}

/** What `fillIn` still has to fetch for this person, or null when nothing. */
export async function whatIsMissing(email: string): Promise<Step | null> {
  return (await read(email)).step;
}

/** The cards for these films, in this order. A match is a favourite's id and shows as its title. Hidden premises show as null. */
export async function cardsFor(email: string, picked: { id: number; matches: number[] }[]): Promise<Card[]> {
  const wanted = sortedIds(new Set(picked.flatMap((s) => [s.id, ...s.matches])));
  const [films, hidden] = await Promise.all([
    rowsOf(
      `select id, title, extract(year from release_date)::int as year, poster_path, runtime, genres, imdb_rating, overview
       from films where id = any($1)`,
      [wanted],
    ),
    rowsOf("select film_id from hidden_premises where owner_email = $1 and film_id = any($2)", [email, wanted]),
  ]);
  const byId = new Map(films.map((f) => [f.id, f]));
  const hiddenIds = new Set(hidden.map((h) => h.film_id));
  return picked.map((s): Card => {
    const f = byId.get(s.id)!;
    return {
      id: f.id, title: f.title, year: f.year, posterPath: f.poster_path, runtime: f.runtime, genres: f.genres, imdbRating: f.imdb_rating,
      premise: hiddenIds.has(f.id) ? null : premise(f.overview), matches: s.matches.map((id) => byId.get(id)!.title),
    };
  });
}

/** The best films for this person from everything stored, at most 100. `complete` is false while `fillIn` has something to fetch. */
export async function loadSuggestions(email: string): Promise<{ cards: Card[]; loved: number; complete: boolean }> {
  const { ranked, loved, step, input } = await read(email);
  if (!input) return { cards: [], loved, complete: true };

  const [setting] = await rowsOf("select min_rating from settings where owner_email = $1", [email]);
  const minRating: number | null = setting ? setting.min_rating : DEFAULT_MIN_RATING; // no row: the usual 7.0, null: off
  const today = new Date().toISOString().slice(0, 10);
  const top = suggest({ ranked, ...input, minRating, today }).slice(0, MAX_CARDS);

  const cards = await cardsFor(email, top);
  return { cards, loved, complete: step === null };
}

/** Hides one film's premise for this person. Already hidden is fine. */
export async function hidePremise(email: string, filmId: number): Promise<void> {
  await getPool().query("insert into hidden_premises (owner_email, film_id) values ($1, $2) on conflict do nothing", [email, filmId]);
}

/** Shows a hidden premise again. Not hidden is fine. */
export async function showPremise(email: string, filmId: number): Promise<void> {
  await getPool().query("delete from hidden_premises where owner_email = $1 and film_id = $2", [email, filmId]);
}
