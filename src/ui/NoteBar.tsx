"use client";

import { useEffect, useState } from "react";
import { nextNotes, noNotes, type Note, type Watched } from "@/client/notes";
import { createQuiet } from "./quiet";

/**
 * How long a message stays. It waits while the mouse or the keyboard is on it. On a wide screen, where it covers nothing, one
 * with Undo stays until the next one (`over` in the CSS).
 */
const STAYS_MS = 8000;

/** What to say about the films on screen: see `nextNotes`. */
export function useNotes(films: Watched[], generation: number): Note | null {
  const [notes, setNotes] = useState(noNotes);
  const next = nextNotes(notes, films, generation);
  if (next !== notes) setNotes(next);
  return next.note;
}

/**
 * What just happened to a film, with Undo. It has its own place in the top row, so nothing in the list moves for it and it
 * never lies over the next film's buttons.
 */
export function NoteBar({ note, onUndo }: { note: Note | null; onUndo(key: string): void }) {
  const [quiet] = useState(createQuiet);
  // After Undo comes "Undo another", in the same place.
  const undo = (key: string) => {
    quiet.start();
    onUndo(key);
  };
  return (
    <div className="note-area" onClickCapture={quiet.stop}>
      {note && <Message key={note.count} note={note} onUndo={undo} />}
    </div>
  );
}

function Message({ note, onUndo }: { note: Note; onUndo(key: string): void }) {
  const [held, setHeld] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = setTimeout(() => setOver(true), STAYS_MS);
    return () => clearTimeout(timer);
  }, [held]);

  const { undo } = note;
  if (over && undo === null) return null;
  return (
    <div
      className={`note${note.kind === "failed" ? " failed" : ""}${over ? " over" : ""}`}
      onPointerEnter={(event) => event.pointerType === "mouse" && setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <p role="status">{note.text}</p>
      {undo !== null && (
        <button className="note-undo" onClick={() => onUndo(undo)}>
          {note.kind === "back" ? "Undo another" : "Undo"}
        </button>
      )}
    </div>
  );
}
