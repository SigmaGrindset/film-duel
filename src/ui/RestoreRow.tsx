import type { FilmTile, Tap } from "@/taste/types";
import { Poster } from "./Poster";
import { answerName } from "./RankRow";
import { SlimRow } from "./SlimRow";

type Props = {
  card: FilmTile & { tap?: Tap };
  /** What became of the film after Restore; a slim row says it. */
  gone: string | null;
  notSaved: boolean;
  onRestore(): void;
  onUndo(): void;
};

/** A film in Settings that can be restored: a hidden one, or one taken out of the ranking (which shows its answer in words). */
export function RestoreRow({ card, gone, notSaved, onRestore, onUndo }: Props) {
  if (gone) return <SlimRow text={gone} title={card.title} notSaved={notSaved} onUndo={onUndo} />;
  return (
    <li className="rank restorable">
      <div className="restore-row">
        <Poster film={card} lazy />
        <div className="rank-info">
          <span className="rank-title">{card.title}</span>
          <span className="rank-sub">
            {card.year}
            {card.tap && <span className={`mark ${card.tap}`}>{answerName[card.tap]}</span>}
          </span>
        </div>
        <button className="quiet" aria-label={`Restore, ${card.title}`} onClick={onRestore}>
          Restore
        </button>
      </div>
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
    </li>
  );
}
