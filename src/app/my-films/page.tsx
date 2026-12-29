import { Door } from "@/ui/Door";
import { Frame } from "@/ui/Frame";

export default function Page() {
  return (
    <Door tab="my-films">
      <Frame current="my-films" left={<h1>My films</h1>} />
    </Door>
  );
}
