import type { Tap } from "@/taste/types";
import type { RankItem } from "@/client/my-films-store";
import { ImdbLink } from "./ImdbLink";
import { Poster } from "./Poster";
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
  /** Also called with the answer the film has already. */
  onAnswer(tap: Tap): void;
  onUnrank(): void;
  onAsk(): void;
  onCancel(): void;
  onRemove(): void;
};

/** One film in the ranking: a compact row that opens its options in place. The button lies over the whole row, and only the IMDb link is above it, at the end of the row, so a tap in the middle opens the row. */
export function RankRow({ item, number, open, asking, onToggle, onAnswer, onUnrank, onAsk, onCancel, onRemove }: Props) {
  const { card, tap, notSaved } = item;
  return (
    <li className="rank" data-film={card.id}>
      <div className="rank-line">
        <button className="rank-row" aria-expanded={open} aria-label={`${number}. ${card.title}, ${answerName[tap]}`} onClick={onToggle} />
        <span className="num" aria-hidden="true">{number}</span>
        <Poster film={card} lazy />
        <div className="rank-info">
          <span className="rank-title" aria-hidden="true">{card.title}</span>
          <span className="rank-sub">
            {card.year}
            <span className={`mark ${tap}`} aria-hidden="true">{answerName[tap]}</span>
          </span>
        </div>
        {card.imdbId && <ImdbLink film={{ ...card, imdbRating: card.imdbRating ?? undefined }} />}
      </div>
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
      {open && !asking && (
        <TapPicker label={`How was ${card.title}?`} current={tap} skip={false} onPick={(place) => onAnswer(place.tap!)}>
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
