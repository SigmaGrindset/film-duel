import { asOwner, badRequest } from "@/server/owner";
import { TmdbDown } from "@/server/tmdb";
import { searchWithPlaces } from "@/server/watchlist";

const MAX_TITLE = 200;

export function GET(request: Request) {
  return asOwner(request, async (email) => {
    const title = new URL(request.url).searchParams.get("title")?.trim();
    if (!title || title.length > MAX_TITLE) return badRequest;
    try {
      return { status: 200, body: { films: await searchWithPlaces(email, title) } };
    } catch (error) {
      if (error instanceof TmdbDown) return { status: 503, body: { error: "TMDB is unavailable" } };
      throw error;
    }
  });
}
