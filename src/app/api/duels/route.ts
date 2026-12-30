import { z } from "zod";
import { loadPairs, saveDuel } from "@/server/duels";
import { asOwner, badRequest } from "@/server/owner";

const film = z.number().int().min(1).max(999_999_999);
const body = z.object({ id: z.uuid(), a: film, b: film, winner: z.enum(["a", "b", "draw"]) }).refine((d) => d.a !== d.b);

const waitingList = /^\d{1,9}-\d{1,9}(,\d{1,9}-\d{1,9})*$/;

export function GET(request: Request) {
  return asOwner(request, async (email) => {
    const waiting = new URL(request.url).searchParams.get("waiting") ?? "";
    if (waiting !== "" && !waitingList.test(waiting)) return badRequest;
    const pairs = waiting === "" ? [] : waiting.split(",").map((p) => p.split("-").map(Number) as [number, number]);
    return { status: 200, body: { pairs: await loadPairs(email, pairs) } };
  });
}

export function POST(request: Request) {
  return asOwner(request, async (email) => {
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success || !(await saveDuel(email, parsed.data))) return badRequest;
    return { status: 204 };
  });
}
