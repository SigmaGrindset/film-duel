import { ImdbDown } from "@/server/imdb";
import { asOwner } from "@/server/owner";
import { fillIn } from "@/server/refresh";
import { TmdbDown } from "@/server/tmdb";

// The very first fill asks TMDB for several hundred things.
export const maxDuration = 300;

export function POST(request: Request) {
  return asOwner(request, async (email) => {
    try {
      await fillIn(email);
      return { status: 204 };
    } catch (error) {
      if (error instanceof TmdbDown) return { status: 503, body: { error: "TMDB is unavailable" } };
      if (error instanceof ImdbDown) return { status: 503, body: { error: "IMDb is unavailable" } };
      throw error;
    }
  });
}
