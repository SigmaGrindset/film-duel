/** What happened to a film, in the place of its card, with Undo (unless `onUndo` is left out: there is no way back). */
export function SlimRow({ text, title, notSaved, onUndo }: { text: string; title: string; notSaved?: boolean; onUndo?(): void }) {
  return (
    <li className="slim">
      <p role="status">{text}</p>
      {onUndo && (
        <button className="quiet" aria-label={`Undo, ${title}`} onClick={onUndo}>
          Undo
        </button>
      )}
      {notSaved && <p className="unsaved" role="alert">Not saved. Try again</p>}
    </li>
  );
}
