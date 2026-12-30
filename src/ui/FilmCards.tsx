"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Changeable } from "@/client/film-changes";
import type { Place } from "@/server/library";
import type { Card } from "@/taste/types";
import { FilmCard } from "./FilmCard";
import { closeRoom, replaceInPlace } from "./in-place";
import { createQuiet } from "./quiet";
import { TapPicker } from "./TapPicker";

/** A button of every card. Without `act` it asks how the film was, and the answer goes to `onSeen`. */
export type Action = { name: string; primary?: boolean; act?(id: number): void };

type Props = {
  items: (Changeable & { card: Card })[];
  /** The element that scrolls. */
  list: HTMLElement | null;
  actions: Action[];
  onSeen(id: number, place: Place): void;
  onHidePremise(id: number): void;
  onShowPremise(id: number): void;
  /** Rows above the films. */
  children?: ReactNode;
};

/**
 * The list of cards of For you and the Watchlist. An answer takes the card off the list, and the next film's buttons land
 * where the pressed ones were. The question how a film was takes the place of the buttons, so nothing moves for it either.
 */
export function FilmCards({ items, list, actions, onSeen, onHidePremise, onShowPremise, children }: Props) {
  /** The film that is asked about, and whether the keyboard asked. */
  const [asking, setAsking] = useState<{ id: number; byKeyboard: boolean } | null>(null);
  const [quiet] = useState(createQuiet);
  useEffect(() => (list ? closeRoom(list) : undefined), [list]);

  const leave = (event: MouseEvent<HTMLElement>, act: () => void) => {
    quiet.start();
    replaceInPlace(list, event.currentTarget, () => {
      setAsking(null);
      act();
    }, event.detail === 0);
  };
  const ask = (id: number, byKeyboard: boolean) => {
    quiet.start();
    setAsking({ id, byKeyboard });
  };
  const cancel = (id: number, byKeyboard: boolean) => {
    quiet.start();
    flushSync(() => setAsking(null));
    if (byKeyboard) list?.querySelector<HTMLElement>(`[data-film="${id}"] .actions button[aria-expanded]`)?.focus({ preventScroll: true });
  };

  return (
    <ul className="films" onClickCapture={quiet.stop}>
      {children}
      {items
        .filter((i) => i.gone === null)
        .map(({ card, premiseHidden, notSaved }) => (
          <FilmCard
            key={card.id}
            card={card}
            premiseHidden={premiseHidden}
            notSaved={notSaved}
            onHidePremise={() => onHidePremise(card.id)}
            onShowPremise={() => onShowPremise(card.id)}
          >
            {asking?.id === card.id ? (
              <TapPicker
                inPlace
                takeFocus={asking.byKeyboard}
                label={`How was ${card.title}?`}
                onPick={(place, event) => leave(event, () => onSeen(card.id, place))}
                onCancel={(byKeyboard) => cancel(card.id, byKeyboard)}
              />
            ) : (
              <div className="actions">
                {actions.map(({ name, primary, act }) => (
                  <button
                    key={name}
                    className={primary ? "primary" : "quiet"}
                    aria-label={`${name}, ${card.title}`}
                    aria-expanded={act ? undefined : false}
                    onClick={(event) => (act ? leave(event, () => act(card.id)) : ask(card.id, event.detail === 0))}
                  >
                    {name}
                  </button>
                ))}
              </div>
            )}
          </FilmCard>
        ))}
    </ul>
  );
}
