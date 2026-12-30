/** What happened to a film, in the place of its card, with Undo. */
export function SlimRow({ text, title, notSaved, onUndo }: { text: string; title: string; notSaved?: boolean; onUndo(): void }) {
  return (
    <li className="slim">
      <p role="status">{text}</p>
      <button className="quiet" aria-label={`Undo, ${title}`} onClick={onUndo}>
        Undo
      </button>
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
    </li>
  );
}
