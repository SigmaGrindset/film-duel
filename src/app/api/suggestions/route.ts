import { loadSuggestions } from "@/server/suggestions";
import { asOwner } from "@/server/owner";

export function GET(request: Request) {
  return asOwner(request, async (email) => ({ status: 200, body: await loadSuggestions(email) }));
}
