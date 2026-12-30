import type { Tap } from "@/taste/types";
import type { UnsortedItem } from "@/client/my-films-store";
import { Poster } from "./Poster";
import { SlimRow } from "./SlimRow";
import { TapPicker } from "./TapPicker";

type Props = {
  item: UnsortedItem;
  open: boolean;
  onToggle(): void;
  onAnswer(tap: Tap): void;
  onRemove(): void;
  onUndo(): void;
};

/** One film not sorted yet. It opens Meh, Liked and Loved in place. "I haven't seen it" needs no question: Undo works. */
export function UnsortedRow({ item, open, onToggle, onAnswer, onRemove, onUndo }: Props) {
  const { card, gone, notSaved } = item;
  if (gone) return <SlimRow text={gone} title={card.title} notSaved={notSaved} onUndo={onUndo} />;
  return (
    <li className="rank">
      <button className="rank-row plain" aria-expanded={open} aria-label={card.year ? `${card.title}, ${card.year}` : card.title} onClick={onToggle}>
        <Poster film={card} lazy />
        <span className="rank-info" aria-hidden="true">
          <span className="rank-title">{card.title}</span>
          <span className="rank-sub">{card.year}</span>
        </span>
      </button>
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
