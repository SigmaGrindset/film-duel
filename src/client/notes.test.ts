import { expect, test } from "vitest";
import { nextNotes, noNotes, type Notes, type Watched } from "./notes";

const film = (key: string, more: Partial<Watched> = {}): Watched => ({ key, title: `Film ${key}`, gone: null, notSaved: false, canUndo: true, ...more });
const gone = (key: string, more: Partial<Watched> = {}) => film(key, { gone: `Film ${key} left`, ...more });
/** Goes through the lists one after another. */
const after = (...lists: Watched[][]): Notes => lists.reduce((notes, films) => nextNotes(notes, films, 1), nextNotes(noNotes, [], 1));

test("nothing changed gives the same object, so a screen that asks on every render does not go round", () => {
  const start = after([film("1"), film("2")]);
  expect(nextNotes(start, [film("1"), film("2")], 1)).toBe(start);
  const left = after([film("1"), film("2")], [gone("1"), film("2")]);
  expect(nextNotes(left, [gone("1"), film("2")], 1)).toBe(left);
});

test("a film that leaves says what became of it, with Undo, and the next one takes its place", () => {
  const one = after([film("1"), film("2")], [gone("1"), film("2")]);
  expect(one.note).toMatchObject({ kind: "gone", text: "Film 1 left", undo: "1" });
  const two = nextNotes(one, [gone("1"), gone("2")], 1);
  expect(two.note).toMatchObject({ text: "Film 2 left", undo: "2" });
  expect(two.note!.count).toBeGreaterThan(one.note!.count);
});

test("a film without a way back has no Undo", () => {
  expect(after([film("1")], [gone("1", { canUndo: false })]).note).toMatchObject({ text: "Film 1 left", undo: null });
});

test("Undo goes on to the film that left before, and stops when there is none", () => {
  const both = after([film("1"), film("2")], [gone("1"), film("2")], [gone("1"), gone("2")]);
  const first = nextNotes(both, [gone("1"), film("2")], 1);
  expect(first.note).toMatchObject({ kind: "back", text: "Film 2 is back", undo: "1" });
  const second = nextNotes(first, [film("1"), film("2")], 1);
  expect(second.note).toMatchObject({ kind: "back", text: "Film 1 is back", undo: null });
});

test("Undo passes over a film that has no way back", () => {
  const notes = after([film("1"), film("2")], [gone("1", { canUndo: false }), film("2")], [gone("1", { canUndo: false }), gone("2")]);
  expect(nextNotes(notes, [gone("1", { canUndo: false }), film("2")], 1).note).toMatchObject({ text: "Film 2 is back", undo: null });
});

test("a film that came back because its save failed says so, without Undo", () => {
  const notes = after([film("1")], [gone("1")], [film("1", { notSaved: true })]);
  expect(notes.note).toMatchObject({ kind: "failed", text: "Couldn't save that. Film 1 is back in the list", undo: null });
  expect(notes.gone).toEqual([]);
});

test("a film that left again because its Undo failed says so, and Undo can be tried again", () => {
  const notes = after([film("1")], [gone("1")], [film("1")], [gone("1", { notSaved: true })]);
  expect(notes.note).toMatchObject({ kind: "failed", text: "Couldn't undo that. Film 1 left", undo: "1" });
  expect(notes.gone.map((g) => g.key)).toEqual(["1"]);
});

test("a film that leaves in another way says the new thing", () => {
  const notes = after([film("1")], [gone("1")], [film("1", { gone: "You loved Film 1" })]);
  expect(notes.note).toMatchObject({ kind: "gone", text: "You loved Film 1", undo: "1" });
  expect(notes.gone).toHaveLength(1);
});

test("a film the list no longer holds takes its message along, and another film's message stays", () => {
  const both = after([film("1"), film("2")], [gone("1"), film("2")], [gone("1"), gone("2")]);
  expect(nextNotes(both, [gone("1")], 1).note).toBeNull();
  const other = nextNotes(both, [gone("2")], 1);
  expect(other.note).toBe(both.note);
  expect(other.gone.map((g) => g.key)).toEqual(["2"]);
});

test("a new list starts with nothing to undo", () => {
  const notes = after([film("1")], [gone("1")]);
  expect(nextNotes(notes, [gone("1")], 2)).toEqual({ generation: 2, gone: [], note: null });
});
