import { z } from "zod";
import { getPool } from "@/server/db";
import { addFilm, setPlace } from "@/server/library";
import { asOwner, badRequest } from "@/server/owner";
import { TmdbDown, TmdbNotFound } from "@/server/tmdb";

// A film that is new here is fetched from TMDB, and its rating may need the whole IMDb file.
export const maxDuration = 60;

const tap = z.enum(["meh", "liked", "loved"]);
const place = z.object({
  state: z.enum(["unsorted", "sorted", "unranked", "watchlist", "hidden", "none"]),
  tap: tap.nullable(),
  skipped: z.boolean(),
});
const placeSchema = place
  .extend({ undo: z.boolean().optional() }) // puts a film back on the watchlist with the date it had
  .refine((p) => p.tap !== null || (p.state !== "sorted" && p.state !== "unranked"));
// What a film can be added as: on the watchlist, or seen (with a tap, or not sorted yet).
const addSchema = place.refine((p) =>
  p.state === "sorted" ? p.tap !== null : (p.state === "watchlist" || p.state === "unsorted") && p.tap === null,
);

const filmIdOf = (filmId: string) => (/^\d{1,9}$/.test(filmId) ? Number(filmId) : null);

export function PUT(request: Request, { params }: { params: Promise<{ filmId: string }> }) {
  return asOwner(request, async (email) => {
    const { filmId } = await params;
    const body = placeSchema.safeParse(await request.json().catch(() => null));
    const id = filmIdOf(filmId);
    if (!body.success || id === null) return badRequest;
    const known = await getPool().query("select 1 from films where id = $1", [id]);
    if (known.rowCount === 0) return { status: 404, body: { error: "No such film" } };
    const { undo, ...next } = body.data;
    await setPlace(email, id, next, { undo });
    return { status: 204 };
  });
}

export function POST(request: Request, { params }: { params: Promise<{ filmId: string }> }) {
  return asOwner(request, async (email) => {
    const { filmId } = await params;
    const body = addSchema.safeParse(await request.json().catch(() => null));
    const id = filmIdOf(filmId);
    if (!body.success || id === null) return badRequest;
    try {
      return { status: 200, body: { result: await addFilm(email, id, body.data) } };
    } catch (error) {
      if (error instanceof TmdbDown) return { status: 503, body: { error: "TMDB is unavailable" } };
      if (error instanceof TmdbNotFound) return { status: 404, body: { error: "No such film" } };
      throw error;
    }
  });
}
