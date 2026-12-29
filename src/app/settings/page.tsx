import { Door } from "@/ui/Door";
import { Frame } from "@/ui/Frame";

export default function Page() {
  return (
    <Door>
      <Frame left={<h1>Settings</h1>} />
    </Door>
  );
}
