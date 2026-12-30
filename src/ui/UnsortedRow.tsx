import type { Tap } from "@/taste/types";
import type { UnsortedItem } from "@/client/my-films-store";
import { ImdbLink } from "./ImdbLink";
import { Poster } from "./Poster";
import { TapPicker } from "./TapPicker";

type Props = {
  item: UnsortedItem;
  open: boolean;
  onToggle(): void;
  onAnswer(tap: Tap): void;
  onRemove(): void;
};

/** One film not sorted yet. It opens Meh, Liked and Loved in place. "I haven't seen it" needs no question: Undo works. */
export function UnsortedRow({ item, open, onToggle, onAnswer, onRemove }: Props) {
  const { card, notSaved } = item;
  return (
    <li className="rank" data-film={card.id}>
      <div className="rank-line plain">
        <button className="rank-row" aria-expanded={open} aria-label={card.year ? `${card.title}, ${card.year}` : card.title} onClick={onToggle} />
        <Poster film={card} lazy />
        <div className="rank-info">
          <span className="rank-title" aria-hidden="true">{card.title}</span>
          <span className="rank-sub">{card.year}</span>
        </div>
        {/* Without the rating, so it does not sway the answer. */}
        {card.imdbId && <ImdbLink film={{ title: card.title, imdbId: card.imdbId }} />}
      </div>
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
      {open && (
        <TapPicker label={`How was ${card.title}?`} skip={false} onPick={(place) => onAnswer(place.tap!)}>
          <button className="quiet" onClick={onRemove}>
            I haven&apos;t seen it
          </button>
        </TapPicker>
      )}
    </li>
  );
}
