"use client";

import type { Place } from "@/server/library";
import { placeFor, type Choice } from "@/client/sort-state";

const choices: { choice: Choice; name: string }[] = [
  { choice: "meh", name: "Meh" },
  { choice: "liked", name: "Liked" },
  { choice: "loved", name: "Loved" },
];

/** How a film seen was: Meh, Liked or Loved, or Skip when it is not remembered well enough. Gives the place to save. */
export function TapPicker({ onPick, label = "How was it?" }: { onPick(place: Place): void; label?: string }) {
  return (
    <div className="pick" role="group" aria-label={label}>
      {choices.map(({ choice, name }) => (
        <button key={choice} className={`answer ${choice}`} onClick={() => onPick(placeFor(choice))}>
          {name}
        </button>
      ))}
      <button className="quiet" onClick={() => onPick(placeFor("skip"))}>
        Skip
      </button>
    </div>
  );
}
