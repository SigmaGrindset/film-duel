import { rank } from "@/taste/ranking";
import type { Duel, FilmTile, Ranked, SortState, Tap } from "@/taste/types";
import { getPool } from "./db";

export type Place = {
  state: "unsorted" | "sorted" | "unranked" | "watchlist" | "hidden" | "none";
  tap: Tap | null;
  skipped: boolean;
};

/** Where a film is for this person. "none" when there is no row. */
export async function place(email: string, filmId: number): Promise<Place> {
  const { rows } = await getPool().query<Place>(
    "select state, tap, skipped from library where owner_email = $1 and film_id = $2",
    [email, filmId],
  );
  return rows[0] ?? { state: "none", tap: null, skipped: false };
}

/** Moves a film. Saying it was not seen (`none`) also deletes this person's duels with it. */
export async function setPlace(email: string, filmId: number, next: Place): Promise<void> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into library (owner_email, film_id, state, tap, skipped) values ($1, $2, $3, $4, $5)
       on conflict (owner_email, film_id) do update set state = excluded.state, tap = excluded.tap, skipped = excluded.skipped`,
      [email, filmId, next.state, next.tap, next.skipped],
    );
    if (next.state === "none") {
      await client.query("delete from duels where owner_email = $1 and (film_a = $2 or film_b = $2)", [email, filmId]);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Every sorted film with its tap, best first, after this person's duels in the order they happened. */
export async function loadRanked(email: string): Promise<Ranked[]> {
  const pool = getPool();
  const films = await pool.query<{ id: number; tap: Tap }>(
    "select film_id as id, tap from library where owner_email = $1 and state = 'sorted' and tap is not null",
    [email],
  );
  const duels = await pool.query<Duel>("select film_a as a, film_b as b, winner from duels where owner_email = $1 order by seq", [email]);
  return rank(films.rows, duels.rows);
}

/** The quick sort: unsorted films that were not skipped, best known first (no votes last, then lowest id), and the counts. */
export async function loadSort(email: string): Promise<SortState> {
  const pool = getPool();
  const queue = await pool.query<FilmTile>(
    `select f.id, f.title, extract(year from f.release_date)::int as year, f.poster_path as "posterPath"
     from library l join films f on f.id = l.film_id
     where l.owner_email = $1 and l.state = 'unsorted' and not l.skipped
     order by f.imdb_votes desc nulls last, f.id`,
    [email],
  );
  const counts = await pool.query<{ sorted: number; loved: number; unsorted: number }>(
    `select count(*) filter (where state = 'sorted') as sorted,
            count(*) filter (where state = 'sorted' and tap = 'loved') as loved,
            count(*) filter (where state = 'unsorted') as unsorted
     from library where owner_email = $1`,
    [email],
  );
  const settings = await pool.query<{ dueling: boolean }>("select dueling from settings where owner_email = $1", [email]);
  const { sorted, loved, unsorted } = counts.rows[0];
  return { queue: queue.rows, sorted, loved, total: sorted + unsorted, dueling: settings.rows[0]?.dueling ?? false };
}

/** Saves whether the owner has moved on to dueling. A first save leaves the minimum rating at its usual 7, a later one never changes it. */
export async function setDueling(email: string, dueling: boolean): Promise<void> {
  await getPool().query(
    `insert into settings (owner_email, dueling) values ($1, $2)
     on conflict (owner_email) do update set dueling = excluded.dueling`,
    [email, dueling],
  );
}
