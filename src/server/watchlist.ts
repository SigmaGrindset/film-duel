import { suggest } from "@/taste/suggest";
import type { Card, FilmTile } from "@/taste/types";
import { getPool } from "./db";
import { loadRanked, type Place } from "./library";
import { candidate, cardsFor, MIN_LOVED, pointersFrom } from "./suggestions";
import { searchFilms } from "./tmdb";

export type WatchlistCard = Card & { addedAt: string; score: number };

/**
 * The films on this person's watchlist, newest first (equal dates by film id), each with how well it matches their favourites.
 * The scores come from `suggest` with only these films as candidates, nothing excluded and no minimum rating. A film it leaves out
 * (not out yet, Balkan, too short...) gets 0 and no matches, and so does every film while fewer than 5 are Loved.
 */
export async function loadWatchlist(email: string): Promise<WatchlistCard[]> {
  const pool = getPool();
  const { rows: listed } = await pool.query(
    `select f.*, l.added_at from library l join films f on f.id = l.film_id
     where l.owner_email = $1 and l.state = 'watchlist' order by l.added_at desc, l.film_id`,
    [email],
  );
  if (listed.length === 0) return [];

  const ranked = await loadRanked(email);
  const scores = new Map<number, { matches: number[]; score: number }>();
  if (ranked.filter((f) => f.tap === "loved").length >= MIN_LOVED) {
    const ids = listed.map((r) => r.id);
    const [pointers, credits] = await Promise.all([
      pointersFrom(ranked.filter((f) => f.tap !== "meh").map((f) => f.id)), // Loved and Liked
      pool.query("select film_id, director_id from directed where film_id = any($1)", [ids]),
    ]);
    const directors = new Map<number, number[]>();
    for (const r of credits.rows) directors.set(r.film_id, [...(directors.get(r.film_id) ?? []), r.director_id]);
    const today = new Date().toISOString().slice(0, 10);
    const candidates = listed.map((r) => candidate(r, directors.get(r.id) ?? []));
    for (const s of suggest({ ranked, pointers, candidates, exclude: new Set(), minRating: null, today })) scores.set(s.id, s);
  }

  const cards = await cardsFor(email, listed.map((r) => ({ id: r.id, matches: scores.get(r.id)?.matches ?? [] })));
  return cards.map((card, i) => ({ ...card, addedAt: (listed[i].added_at as Date).toISOString(), score: scores.get(card.id)?.score ?? 0 }));
}

/** What TMDB finds for a title, in its order, with where each film is for this person. Nothing is stored. Throws TmdbDown. */
export async function searchWithPlaces(email: string, title: string): Promise<(FilmTile & { place: Place["state"] })[]> {
  const found = await searchFilms(title);
  const { rows } = await getPool().query<{ film_id: number; state: Place["state"] }>(
    "select film_id, state from library where owner_email = $1 and film_id = any($2)",
    [email, found.map((f) => f.id)],
  );
  const placeOf = new Map(rows.map((r) => [r.film_id, r.state]));
  return found.map((f) => ({
    id: f.id, title: f.title, year: f.releaseDate ? Number(f.releaseDate.slice(0, 4)) : null, posterPath: f.posterPath,
    place: placeOf.get(f.id) ?? "none",
  }));
}
