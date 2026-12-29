import { Door } from "@/ui/Door";
import { Frame } from "@/ui/Frame";

export default function Page() {
  return (
    <Door tab="for-you">
      <Frame current="for-you" left={<h1>For you</h1>} />
    </Door>
  );
}
