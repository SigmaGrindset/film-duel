import { Door } from "@/ui/Door";
import { Frame } from "@/ui/Frame";

export default function Page() {
  return (
    <Door tab="watchlist">
      <Frame current="watchlist" left={<h1>Watchlist</h1>} />
    </Door>
  );
}
