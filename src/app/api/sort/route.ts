import { z } from "zod";
import { loadSort, setDueling } from "@/server/library";
import { asOwner, badRequest } from "@/server/owner";

const body = z.object({ dueling: z.boolean() });

export function GET(request: Request) {
  return asOwner(request, async (email) => ({ status: 200, body: await loadSort(email) }));
}

export function PUT(request: Request) {
  return asOwner(request, async (email) => {
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return badRequest;
    await setDueling(email, parsed.data.dueling);
    return { status: 204 };
  });
}
