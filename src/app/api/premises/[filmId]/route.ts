import { getPool } from "@/server/db";
import { asOwner, badRequest } from "@/server/owner";
import { hidePremise, showPremise } from "@/server/suggestions";

/** Hides (PUT) or shows (DELETE) a film's premise. Doing it twice is fine. */
const change = (work: (email: string, filmId: number) => Promise<void>) =>
  (request: Request, { params }: { params: Promise<{ filmId: string }> }) =>
    asOwner(request, async (email) => {
      const { filmId } = await params;
      if (!/^\d{1,9}$/.test(filmId)) return badRequest;
      const known = await getPool().query("select 1 from films where id = $1", [Number(filmId)]);
      if (known.rowCount === 0) return { status: 404, body: { error: "No such film" } };
      await work(email, Number(filmId));
      return { status: 204 };
    });

export const PUT = change(hidePremise);
export const DELETE = change(showPremise);
