import { z } from "zod";
import { asOwner, badRequest } from "@/server/owner";
import { loadSettings, setMinRating } from "@/server/settings";
import { MIN_RATING_CHOICES } from "@/taste/suggest";

// A missing minRating is not the same as null (off), so it is refused.
const body = z.object({ minRating: z.number().nullable() }).refine((b) => MIN_RATING_CHOICES.includes(b.minRating));

export function GET(request: Request) {
  return asOwner(request, async (email) => ({ status: 200, body: await loadSettings(email) }));
}

export function PUT(request: Request) {
  return asOwner(request, async (email) => {
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest;
    await setMinRating(email, parsed.data.minRating);
    return { status: 204 };
  });
}
