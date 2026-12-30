import { readFile } from "node:fs/promises";
import { getMigrations } from "better-auth/db/migration";
import { getAuth } from "@/server/auth";
import { getPool } from "@/server/db";
import { saveDetails, updateRatings } from "@/server/films";
import { filmDetails, findByImdbId, inBatches } from "@/server/tmdb";
import { readWatched } from "./watched-films";

/** Creates the login tables and the app's tables. Safe to run again. */
export async function createTables(): Promise<void> {
  await (await getMigrations(getAuth().options)).runMigrations();
  await getPool().query(await readFile("src/server/schema.sql", "utf8"));
}

/**
 * Creates the tables and puts the 210 watched films in the owner's library as `unsorted`. Safe to run again: it only
 * looks up films it does not have yet, never resets an answer, and never brings back a film the owner took out.
 * Returns the films TMDB cannot find, like "12 Angry Men (1957)".
 */
export async function setupDb(ownerEmail: string): Promise<{ notFound: string[] }> {
  await createTables();
  const pool = getPool();
  const watched = readWatched();
  const have = await pool.query<{ imdb_id: string }>("select imdb_id from films where imdb_id = any($1)", [watched.map((w) => w.imdbId)]);
  const known = new Set(have.rows.map((r) => r.imdb_id));
  const todo = watched.filter((w) => !known.has(w.imdbId));

  // Each film is saved as soon as it arrives, so a run that fails halfway does not start from zero.
  const ids = await inBatches(todo, async (w) => {
    const id = await findByImdbId(w.imdbId);
    if (id !== null) await saveDetails(await filmDetails(id));
    return id;
  });
  const notFound = todo.filter((_, i) => ids[i] === null).map((w) => `${w.title} (${w.year})`);
  const found = ids.filter((id): id is number => id !== null);


  await pool.query(
    `insert into library (owner_email, film_id, state)
     select $1, id, 'unsorted' from films where imdb_id = any($2) or id = any($3)
     on conflict do nothing`,
    [ownerEmail.toLowerCase(), watched.map((w) => w.imdbId), found],
  );
  await updateRatings("new");
  return { notFound };
}
