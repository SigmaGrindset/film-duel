import { getPool } from "./db";
import { inBatches, directedBy, filmDetails, recommendations, TmdbDown, TmdbNotFound, type FilmBrief } from "./tmdb";
import { markDetailed, replaceFilmography, replaceRecommendations, saveBriefs, saveDetails, updateRatings } from "./films";
import { whatIsMissing, type Step } from "./suggestions";

const AT_ONCE = 8;

/** Runs the work for each id, 8 at a time, waiting for a whole batch even when part of it failed. Then throws the failure, TmdbDown first. */
async function each(ids: number[], work: (id: number) => Promise<void>): Promise<void> {
  const safely = (id: number) => work(id).then((): { error?: unknown } => ({}), (error: unknown) => ({ error }));
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    const failed = (await inBatches(ids.slice(i, i + AT_ONCE), safely, AT_ONCE)).filter((r) => "error" in r);
    if (failed.length > 0) throw (failed.find((r) => r.error instanceof TmdbDown) ?? failed[0]).error;
  }
}

/** TMDB not knowing a film or person counts as looked up with nothing found, so it is not asked again. */
async function orNothing<T>(fetch: Promise<T>, nothing: T): Promise<T> {
  try {
    return await fetch;
  } catch (error) {
    if (error instanceof TmdbNotFound) return nothing;
    throw error;
  }
}

/** The films are saved before the list that points to them, and on their own, so no connection is held while waiting for another. */
async function listed(films: FilmBrief[]): Promise<number[]> {
  await saveBriefs(films);
  return films.map((f) => f.id);
}

/** Fetches and stores one step, saving each film as it comes. */
export async function doStep(step: Step): Promise<void> {
  switch (step.kind) {
    case "details":
      return each(step.ids, async (id) => {
        const details = await orNothing(filmDetails(id), null);
        if (details) await saveDetails(details);
        else await markDetailed(id);
      });
    case "recommendations":
      return each(step.ids, async (id) => replaceRecommendations(id, await listed(await orNothing(recommendations(id), []))));
    case "directors":
      return each(step.ids, async (id) => replaceFilmography(id, await listed(await orNothing(directedBy(id), []))));
    case "ratings":
      return updateRatings("new");
  }
}

/**
 * Fetches what is missing for this person's suggestions and stores it as it goes, so a run cut off continues where it stopped.
 * Throws TmdbDown when TMDB gives up and ImdbDown when only the ratings file fails. What was stored stays.
 */
export async function fillIn(email: string): Promise<void> {
  let before = "";
  for (let step = await whatIsMissing(email); step; step = await whatIsMissing(email)) {
    // Each step stores or marks everything it asked for. The same step twice means that went wrong: stop instead of asking forever.
    const now = JSON.stringify(step);
    if (now === before) throw new Error(`Nothing was stored for the step ${now}`);
    before = now;
    await doStep(step);
  }
}

const REFETCH_AFTER_DAYS = 90;
const REFETCH_AT_MOST = 200;

/** Deletes films nobody needs and then the directors left without a film. */
async function deleteUnneeded(): Promise<void> {
  const pool = getPool();
  await pool.query(
    `with needed as (
       select film_id from library
       union select to_film from recommendations
       union select film_id from hidden_premises
       union select film_a from duels
       union select film_b from duels
       union select film_id from directed where director_id in
         (select d.director_id from directed d join library l on l.film_id = d.film_id)
     )
     delete from films where id not in (select film_id from needed)`,
  );
  await pool.query("delete from directors where id not in (select director_id from directed)");
}

/** Fetches again the details that are over 90 days old, 200 films a day at most, the oldest first. */
async function refetchOldDetails(): Promise<void> {
  const { rows } = await getPool().query<{ id: number }>(
    `select id from films where detailed_at < now() - make_interval(days => $1) order by detailed_at limit $2`,
    [REFETCH_AFTER_DAYS, REFETCH_AT_MOST],
  );
  if (rows.length > 0) await doStep({ kind: "details", ids: rows.map((r) => r.id) });
}

/**
 * The daily run: ratings first, because the rest may use up the time; then every owner's suggestions, the cleaning, and old details.
 * Each part runs even when another failed, and it is safe to run again. If anything failed it throws at the end, naming the parts.
 * Failures are logged without the owner's email.
 */
export async function daily(): Promise<void> {
  const failed: string[] = [];
  const attempt = async (part: string, work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      console.error(`The daily run failed in ${part}:`, error instanceof Error ? error.message : String(error));
      if (!failed.includes(part)) failed.push(part);
    }
  };
  await attempt("ratings", () => updateRatings("all"));
  await attempt("suggestions", async () => {
    const { rows } = await getPool().query<{ owner_email: string }>("select distinct owner_email from library order by owner_email");
    for (const { owner_email } of rows) await attempt("suggestions", () => fillIn(owner_email));
  });
  await attempt("cleaning", deleteUnneeded);
  await attempt("details", refetchOldDetails);
  if (failed.length > 0) throw new Error(`The daily run failed in: ${failed.join(", ")}`);
}
