import { nextPairs } from "@/taste/pairs";
import type { Duel, FilmTile } from "@/taste/types";
import { getPool } from "./db";
import { loadRanked } from "./library";

const PAIRS_AHEAD = 10;
const RECENT = 200;

export type Answer = Duel & { id: string };

/** The next 10 pairs. `waiting` are pairs the phone already holds, so they count as just met. */
export async function loadPairs(email: string, waiting: [number, number][]): Promise<[FilmTile, FilmTile][]> {
  const pool = getPool();
  const ranked = await loadRanked(email);
  if (ranked.length < 2) return [];
  const { rows } = await pool.query<{ a: number; b: number }>(
    `select a, b from (select seq, film_a as a, film_b as b from duels where owner_email = $1 order by seq desc limit ${RECENT}) last
     order by seq`,
    [email],
  );
  const pairs = nextPairs(ranked, [...rows.map((r): [number, number] => [r.a, r.b]), ...waiting], PAIRS_AHEAD);
  const tiles = await pool.query<FilmTile>(
    `select id, title, extract(year from release_date)::int as year, poster_path as "posterPath" from films where id = any($1)`,
    [pairs.flat()],
  );
  const byId = new Map(tiles.rows.map((t) => [t.id, t]));
  return pairs.map(([a, b]) => [byId.get(a)!, byId.get(b)!]);
}

const exists = async (id: string) => (await getPool().query("select 1 from duels where id = $1", [id])).rowCount === 1;

/**
 * Saves an answer. A saved id is a success whatever changed since: the phone is only retrying. False when a film is not
 * one of this person's sorted films. The insert and the check are one statement, so a film cannot be unsorted in between.
 */
export async function saveDuel(email: string, answer: Answer): Promise<boolean> {
  if (await exists(answer.id)) return true;
  const { rowCount } = await getPool().query(
    `insert into duels (id, owner_email, film_a, film_b, winner)
     select $1::uuid, $2, $3::int, $4::int, $5
     where (select count(*) from library where owner_email = $2 and state = 'sorted' and film_id in ($3::int, $4::int)) = 2
     on conflict (id) do nothing`,
    [answer.id, email, answer.a, answer.b, answer.winner],
  );
  // Nothing inserted can also mean an identical request saved the id a moment ago.
  return rowCount === 1 || (await exists(answer.id));
}

/**
 * Removes this person's own duel. Another person's duel, or one already gone, is left alone. A duel that is not saved yet
 * can't be removed, so the phone sends an undo only after its answer was confirmed, one at a time. An undo that arrived
 * first would do nothing, and the answer would stay.
 */
export async function deleteDuel(email: string, id: string): Promise<void> {
  await getPool().query("delete from duels where id = $1 and owner_email = $2", [id, email]);
}
