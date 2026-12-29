import { getPool } from "./db";
import type { FilmDetails } from "./tmdb";

/** Empties the app's own tables. The login tables stay, so tests keep their sessions. */
export async function emptyTables(): Promise<void> {
  await getPool().query("truncate films, directors, library, duels, hidden_premises, settings cascade");
}

/** A film like the fake TMDB's film n, with its IMDb ID. */
export const film = (n: number, more: Partial<FilmDetails> = {}): FilmDetails => ({
  id: n, title: `Film ${n}`, releaseDate: "2000-01-01", originalLanguage: "en", adult: false, overview: `The story of film ${n}.`,
  posterPath: `/poster${n}.jpg`, tmdbRating: 7.1, tmdbVotes: 1000 + n,
  imdbId: `tt${String(n).padStart(7, "0")}`, runtime: 100, genres: ["Drama"], directors: [{ id: 501, name: "Director 1" }], ...more,
});
