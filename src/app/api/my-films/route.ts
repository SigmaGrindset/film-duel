import { asOwner } from "@/server/owner";
import { loadMyFilms } from "@/server/my-films";

export function GET(request: Request) {
  return asOwner(request, async (email) => ({ status: 200, body: await loadMyFilms(email) }));
}
