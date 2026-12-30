/** A film on a list screen, as the message in the top row needs it. `key` is unique on the screen. */
export type Watched = { key: string; title: string; gone: string | null; notSaved: boolean; canUndo: boolean };
/** What the top row says. `undo`: the film its button brings back, or null for no button. `count` is different for every message. */
export type Note = { kind: "gone" | "back" | "failed"; text: string; undo: string | null; count: number };
export type Notes = {
  /** Counts lists: a new list starts with nothing to undo. */
  generation: number;
  /** The films that left the list, oldest first. */
  gone: { key: string; text: string; canUndo: boolean }[];
  note: Note | null;
};
export const noNotes: Notes = { generation: 0, gone: [], note: null };

/**
 * What to say after the list changed. A film that leaves the list says what became of it, with Undo. After Undo the button
 * goes on to the film that left before it, so several answers can be taken back in a row. A film that came back because
 * its save failed says so, and so does one that left again because its Undo failed. Gives `before` itself when nothing changed.
 */
export function nextNotes(before: Notes, films: Watched[], generation: number): Notes {
  if (generation !== before.generation) return { generation, gone: [], note: null };

  const now = new Map(films.map((f) => [f.key, f]));
  const textOf = new Map(before.gone.map((g) => [g.key, g.text]));
  const left = films.filter((f) => f.gone !== null && textOf.get(f.key) !== f.gone);
  const staying = before.gone.filter((g) => now.get(g.key)?.gone === g.text);
  if (left.length === 0 && staying.length === before.gone.length) return before;

  const gone = [...staying, ...left.map((f) => ({ key: f.key, text: f.gone!, canUndo: f.canUndo }))];
  const returned = before.gone.map((g) => now.get(g.key)).filter((f) => f !== undefined && f.gone === null);
  const count = (before.note?.count ?? 0) + 1;
  const last = left.at(-1);
  const failed = returned.find((f) => f!.notSaved);
  const back = returned.at(-1);

  let note: Note | null;
  if (last?.notSaved) note = { kind: "failed", text: `Couldn't undo that. ${last.gone}`, undo: last.canUndo ? last.key : null, count };
  else if (last) note = { kind: "gone", text: last.gone!, undo: last.canUndo ? last.key : null, count };
  else if (failed) note = { kind: "failed", text: `Couldn't save that. ${failed.title} is back in the list`, undo: null, count };
  else if (back) note = { kind: "back", text: `${back.title} is back`, undo: gone.findLast((g) => g.canUndo)?.key ?? null, count };
  // A film the list no longer holds can't be undone here, so a message about it goes. Any other message stays.
  else note = before.note && (before.note.undo === null || gone.some((g) => g.key === before.note!.undo)) ? before.note : null;
  return { generation, gone, note };
}
