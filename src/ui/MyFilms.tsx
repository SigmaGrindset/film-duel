"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { Part } from "@/client/my-films-store";
import { useMyFilms } from "@/client/use-my-films";
import { AddingRow } from "./AddingRow";
import { AddLink } from "./AddLink";
import { Frame } from "./Frame";
import { bringBack } from "./in-place";
import { NoteBar, useNotes } from "./NoteBar";
import { createQuiet } from "./quiet";
import { RankRow } from "./RankRow";
import { Taste } from "./Taste";
import { UnsortedRow } from "./UnsortedRow";

const parts: { part: Part; name: string }[] = [
  { part: "ranking", name: "Ranking" },
  { part: "taste", name: "Taste" },
  { part: "unsorted", name: "Unsorted" },
];

/** The My films tab: every sorted film in order, what the owner's taste says, and the films not sorted yet. */
export function MyFilms() {
  const view = useMyFilms();
  const router = useRouter();
  const { loading, loaded, part } = view;
  const [list, setList] = useState<HTMLElement | null>(null);
  /** The one row that is open, and whether its question is showing. It belongs to the list it was opened in: a new list has none open. */
  const [opened, setOpen] = useState<{ id: number; asking: boolean; generation: number } | null>(null);
  const open = opened?.generation === view.generation ? opened : null;

  // While a row is open the lists stay where they are: reads that land wait until it closes.
  const { holdRows } = view;
  const isOpen = open !== null;
  useEffect(() => {
    holdRows(isOpen);
  }, [holdRows, isOpen]);

  // A new list starts at the top. The page's own lists are read again without it.
  useEffect(() => {
    list?.scrollTo(0, 0);
  }, [list, view.generation]);

  const [quiet] = useState(createQuiet);
  /** Closes the row for an answer. What was below it is then under the finger, so a double tap must not reach that. */
  const closeFor = (act: () => unknown) => () => {
    quiet.start();
    setOpen(null);
    act();
  };
  const toggle = (id: number) => setOpen(open?.id === id ? null : { id, asking: false, generation: view.generation });
  const choosePart = (next: Part) => {
    setOpen(null);
    view.setPart(next);
  };

  async function continueSorting() {
    if ((await view.continueSorting()) === "saved") router.push("/");
  }

  // A film may be in both lists for a moment, so the key names the list too.
  const note = useNotes(
    [
      ...view.ranking.map((i) => ({ key: `ranking ${i.card.id}`, title: i.card.title, gone: i.gone, notSaved: i.notSaved, canUndo: i.canUndo })),
      ...view.unsorted.map((i) => ({ key: `unsorted ${i.card.id}`, title: i.card.title, gone: i.gone, notSaved: i.notSaved, canUndo: true })),
    ],
    view.generation,
  );
  const undo = (key: string) => {
    const [from, id] = key.split(" ");
    setOpen(null);
    bringBack(list, Number(id), () => (from === "ranking" ? view.restore : view.undoUnsorted)(Number(id)));
  };

  const say = (text: string, role?: "status" | "alert") => <p className="notice" role={role}>{text}</p>;
  const adding = view.rows.map((row) => <AddingRow key={row.id} row={row} onRetry={() => view.retryAdd(row.id)} />);
  const ranking = view.ranking.filter((i) => !i.gone);
  const left = view.unsorted.filter((i) => !i.gone);

  let page;
  if (loading) page = say("Loading your films", "status");
  else if (!loaded) {
    page = (
      <div className="notice">
        <p role="alert">Couldn&apos;t load your films. {view.loadFailed === "offline" ? "Check your connection." : "Something went wrong on our side."}</p>
        <button className="primary" onClick={view.retry}>
          Try again
        </button>
      </div>
    );
  } else {
    const body =
      part === "taste" ? (
        <Taste lines={view.taste} />
      ) : part === "unsorted" ? (
        <>
          <div className="unsorted-top">
            <p className="lead-line">{left.length === 0 ? "Every film is sorted" : `${left.length} ${left.length === 1 ? "film" : "films"} left`}</p>
            {left.some((i) => !i.skipped) && (
              <button className="primary" disabled={view.continuing} onClick={continueSorting}>
                Continue sorting
              </button>
            )}
            {view.continueFailed && <p className="unsaved" role="alert">Not saved. Try again</p>}
          </div>
          <ul className="films">
            {left.map((item) => (
              <UnsortedRow
                key={item.card.id}
                item={item}
                open={open?.id === item.card.id}
                onToggle={() => toggle(item.card.id)}
                onAnswer={(tap) => closeFor(() => view.sortUnsorted(item.card.id, tap))()}
                onRemove={closeFor(() => view.removeUnsorted(item.card.id))}
              />
            ))}
          </ul>
        </>
      ) : ranking.length === 0 ? (
        <div className="notice">
          <p className="lead">No films sorted yet</p>
          <Link className="text" href="/">
            Sort films in Duel
          </Link>
        </div>
      ) : (
        <ul className="films">
          {ranking.map((item, at) => {
            const id = item.card.id;
            return (
              <RankRow
                key={id}
                item={item}
                number={at + 1}
                open={open?.id === id}
                asking={open?.id === id && open.asking}
                onToggle={() => toggle(id)}
                onAnswer={(tap) => closeFor(() => tap !== item.tap && view.answer(id, tap))()}
                onUnrank={closeFor(() => view.unrank(id))}
                onAsk={() => setOpen({ id, asking: true, generation: view.generation })}
                onCancel={() => setOpen({ id, asking: false, generation: view.generation })}
                onRemove={closeFor(() => view.remove(id))}
              />
            );
          })}
        </ul>
      );
    page = (
      <>
        {adding.length > 0 && <ul className="films">{adding}</ul>}
        {body}
      </>
    );
  }

  return (
    <Frame
      current="my-films"
      left={<h1>My films</h1>}
      note={<NoteBar note={loading ? null : note} onUndo={undo} />}
      right={<AddLink href="/my-films/add" />}
    >
      <div className="bar">
        <div className="switch parts" role="group" aria-label="Show">
          {parts.map(({ part: p, name }) => (
            <button key={p} aria-pressed={part === p} onClick={() => choosePart(p)}>
              {name}
            </button>
          ))}
        </div>
        {view.offline && <span className="offline" role="status">Offline</span>}
      </div>
      {loading ? page : <div ref={setList} className="feed mine" onClickCapture={quiet.stop}>{page}</div>}
    </Frame>
  );
}
