"use client";

import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import type { Place } from "@/server/library";
import type { Tap } from "@/taste/types";
import { placeFor, type Choice } from "@/client/sort-state";

const choices: { choice: Choice; name: string }[] = [
  { choice: "meh", name: "Meh" },
  { choice: "liked", name: "Liked" },
  { choice: "loved", name: "Loved" },
];

type Props = {
  onPick(place: Place, event: MouseEvent<HTMLElement>): void;
  label?: string;
  /** The answer the film has now, marked as pressed. Leave it out where there is none. */
  current?: Tap;
  /** Without Skip the picker is for a film that is sorted already. */
  skip?: boolean;
  /** The picker stands where a card's buttons were, in the same size, and `onCancel` brings them back. */
  inPlace?: boolean;
  /** Moves the keyboard to the first answer, for when the button that opened the picker is gone. */
  takeFocus?: boolean;
  onCancel?(byKeyboard: boolean): void;
  /** More buttons under the answers, across the width. */
  children?: ReactNode;
};

/**
 * How a film seen was: Meh, Liked or Loved, or Skip when it is not remembered well enough. Gives the place to save.
 * When it opens it scrolls into view as far as needed, so a picker opened low on the screen is not cut off.
 */
export function TapPicker({ onPick, label = "How was it?", current, skip = true, inPlace = false, takeFocus = false, onCancel, children }: Props) {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (takeFocus) group.current?.querySelector("button")?.focus({ preventScroll: true });
    // "nearest": nothing moves when it already fits. The room under it is `scroll-margin` in the CSS.
    if (!inPlace) group.current?.scrollIntoView({ block: "nearest", behavior: "instant" });
  }, [inPlace, takeFocus]);
  return (
    <div
      ref={group}
      className={inPlace ? "actions asking" : skip ? "pick" : "pick no-skip"}
      role="group"
      aria-label={label}
      onKeyDown={onCancel && ((event) => event.key === "Escape" && onCancel(true))}
    >
      {choices.map(({ choice, name }) => (
        <button
          key={choice}
          className={`answer ${choice}`}
          aria-pressed={current === undefined ? undefined : current === choice}
          onClick={(event) => onPick(placeFor(choice), event)}
        >
          {name}
        </button>
      ))}
      {skip && (
        <button className="quiet" onClick={(event) => onPick(placeFor("skip"), event)}>
          Skip
        </button>
      )}
      {onCancel && (
        <button className="quiet close" aria-label="Cancel" onClick={(event) => onCancel(event.detail === 0)}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </button>
      )}
      {children && <div className="pick-more">{children}</div>}
    </div>
  );
}
