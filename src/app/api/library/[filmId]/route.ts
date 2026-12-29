import { z } from "zod";
import { getPool } from "@/server/db";
import { setPlace } from "@/server/library";
import { asOwner, badRequest } from "@/server/owner";

const tap = z.enum(["meh", "liked", "loved"]);
const placeSchema = z
  .object({
    state: z.enum(["unsorted", "sorted", "unranked", "watchlist", "hidden", "none"]),
    tap: tap.nullable(),
    skipped: z.boolean(),
  })
  .refine((p) => p.tap !== null || (p.state !== "sorted" && p.state !== "unranked"));

export function PUT(request: Request, { params }: { params: Promise<{ filmId: string }> }) {
  return asOwner(request, async (email) => {
    const { filmId } = await params;
    const body = placeSchema.safeParse(await request.json().catch(() => null));
    const id = /^\d{1,9}$/.test(filmId) ? Number(filmId) : null;
    if (!body.success || id === null) return badRequest;
    const known = await getPool().query("select 1 from films where id = $1", [id]);
    if (known.rowCount === 0) return { status: 404, body: { error: "No such film" } };
    await setPlace(email, id, body.data);
    return { status: 204 };
  });
}
