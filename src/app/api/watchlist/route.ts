import { asOwner } from "@/server/owner";
import { loadWatchlist } from "@/server/watchlist";

export function GET(request: Request) {
  return asOwner(request, async (email) => ({ status: 200, body: { cards: await loadWatchlist(email) } }));
}
