import type { Tap } from "@/taste/types";
import type { RankItem } from "@/client/my-films-store";
import { Poster } from "./Poster";
import { SlimRow } from "./SlimRow";
import { TapPicker } from "./TapPicker";

export const answerName: Record<Tap, string> = { meh: "Meh", liked: "Liked", loved: "Loved" };

type Props = {
  item: RankItem;
  /** Its place in the ranking, counting only films still ranked. */
  number: number;
  open: boolean;
  /** The question before "I haven't seen it" is showing. */
  asking: boolean;
  onToggle(): void;
  onAnswer(tap: Tap): void;
  onUnrank(): void;
  onAsk(): void;
  onCancel(): void;
  onRemove(): void;
  onUndo(): void;
};

/** One film in the ranking: a compact row that is one button. It opens its options in place. */
export function RankRow({ item, number, open, asking, onToggle, onAnswer, onUnrank, onAsk, onCancel, onRemove, onUndo }: Props) {
  const { card, tap, gone, notSaved } = item;
  if (gone) return <SlimRow text={gone} title={card.title} notSaved={notSaved} onUndo={item.canUndo ? onUndo : undefined} />;
  return (
    <li className="rank">
      <button className="rank-row" aria-expanded={open} aria-label={`${number}. ${card.title}, ${answerName[tap]}`} onClick={onToggle}>
        <span className="num" aria-hidden="true">{number}</span>
        <Poster film={card} lazy />
        <span className="rank-info" aria-hidden="true">
          <span className="rank-title">{card.title}</span>
          <span className="rank-sub">{[card.year, card.imdbRating === null ? null : `IMDb ${card.imdbRating.toFixed(1)}`].filter(Boolean).join(" · ")}</span>
        </span>
        <span className={`mark ${tap}`} aria-hidden="true">{answerName[tap]}</span>
      </button>
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
      {open && !asking && (
        <TapPicker label={`How was ${card.title}?`} current={tap} skip={false} onPick={(place) => (place.tap === tap ? onToggle() : onAnswer(place.tap!))}>
          <button className="quiet" onClick={onUnrank}>
            Don&apos;t rank it
          </button>
          <button className="quiet" onClick={onAsk}>
            I haven&apos;t seen it
          </button>
        </TapPicker>
      )}
      {open && asking && (
        <div className="ask" role="group" aria-label={`Take out ${card.title}`}>
          <p>This takes {card.title} out of your films and deletes its duels.</p>
          <div className="ask-buttons">
            <button className="quiet danger" onClick={onRemove}>
              I haven&apos;t seen it
            </button>
            <button className="quiet" onClick={onCancel}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
