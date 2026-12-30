import { AddFilm } from "@/ui/AddFilm";
import { Door } from "@/ui/Door";

export default function Page() {
  return (
    <Door tab="my-films">
      <AddFilm tab="my-films" />
    </Door>
  );
}
