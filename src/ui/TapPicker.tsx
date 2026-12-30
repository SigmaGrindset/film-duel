"use client";

import { useEffect, useRef, type ReactNode } from "react";
import type { Place } from "@/server/library";
import type { Tap } from "@/taste/types";
import { placeFor, type Choice } from "@/client/sort-state";

const choices: { choice: Choice; name: string }[] = [
  { choice: "meh", name: "Meh" },
  { choice: "liked", name: "Liked" },
  { choice: "loved", name: "Loved" },
];

type Props = {
  onPick(place: Place): void;
  label?: string;
  /** The answer the film has now, marked as pressed. Leave it out where there is none. */
  current?: Tap;
  /** Without Skip the picker is for a film that is sorted already. */
  skip?: boolean;
  /** More buttons under the answers, across the width. */
  children?: ReactNode;
};

/**
 * How a film seen was: Meh, Liked or Loved, or Skip when it is not remembered well enough. Gives the place to save.
 * When it opens it scrolls into view as far as needed, so a picker opened low on the screen is not cut off.
 */
export function TapPicker({ onPick, label = "How was it?", current, skip = true, children }: Props) {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // "nearest": nothing moves when it already fits. The room under it is `scroll-margin` in the CSS.
    group.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, []);
  return (
    <div ref={group} className={skip ? "pick" : "pick no-skip"} role="group" aria-label={label}>
      {choices.map(({ choice, name }) => (
        <button
          key={choice}
          className={`answer ${choice}`}
          aria-pressed={current === undefined ? undefined : current === choice}
          onClick={() => onPick(placeFor(choice))}
        >
          {name}
        </button>
      ))}
      {skip && (
        <button className="quiet" onClick={() => onPick(placeFor("skip"))}>
          Skip
        </button>
      )}
      {children && <div className="pick-more">{children}</div>}
    </div>
  );
}
