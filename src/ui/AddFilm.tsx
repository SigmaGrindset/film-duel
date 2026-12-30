"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { MAX_TITLE } from "@/client/search-store";
import { useSearch } from "@/client/use-search";
import { Frame } from "./Frame";
import { SearchResult } from "./SearchResult";

/** The tabs that have an "Add a film" page, and where its back link goes. */
const parents = { watchlist: { href: "/watchlist", name: "Watchlist" }, "my-films": { href: "/my-films", name: "My films" } } as const;

/** Add a film: search any film by name and put it on the watchlist or among the films seen. `tab` is the tab it belongs to. */
export function AddFilm({ tab }: { tab: keyof typeof parents }) {
  const search = useSearch();
  const field = useRef<HTMLInputElement>(null);
  const parent = parents[tab];

  useEffect(() => {
    field.current?.focus();
  }, []);

  const top = (
    <>
      <Link className="back" href={parent.href} aria-label={`Back to ${parent.name}`}>
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M15 4 7 12l8 8" />
        </svg>
      </Link>
      <h1>Add a film</h1>
    </>
  );
  const failed = search.status === "unavailable" || search.status === "offline";

  return (
    <Frame current={tab} left={top}>
      <div className="bar">
        <form className="search" role="search" onSubmit={(event) => {
            event.preventDefault();
            search.submit();
            // The keyboard would cover the results.
            field.current?.blur();
          }}>
          <input
            ref={field}
            type="search"
            enterKeyHint="search"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            aria-label="Film title"
            placeholder="Film title"
            maxLength={MAX_TITLE}
            value={search.query}
            onChange={(event) => search.type(event.target.value)}
          />
        </form>
      </div>
      <div className="feed">
        {search.status === "searching" && search.results === null && <p className="notice" role="status">Searching</p>}
        {failed && (
          <div className="notice">
            <p role="alert">{search.status === "offline" ? "No connection" : "Search is unavailable right now"}</p>
            <button className="primary" onClick={search.retry}>
              Try again
            </button>
          </div>
        )}
        {search.status !== "idle" && !failed && search.results?.length === 0 && <p className="notice" role="status">No films found</p>}
        {!failed && search.results && search.results.length > 0 && (
          <ul className="films">
            {search.results.map((result) => (
              <SearchResult key={result.film.id} result={result} onAdd={(place) => search.add(result.film.id, place)} />
            ))}
          </ul>
        )}
      </div>
    </Frame>
  );
}
