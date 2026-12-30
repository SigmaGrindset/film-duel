import type { AddRow } from "@/client/add-store";

/** A film added from the search that is not on the list yet: "Adding X", or "Couldn't add X" with Try again. */
export function AddingRow({ row, onRetry }: { row: AddRow; onRetry(): void }) {
  if (row.status === "adding") {
    return (
      <li className="slim">
        <p role="status">Adding {row.title}</p>
      </li>
    );
  }
  return (
    <li className="slim">
      <p role="alert">Couldn&apos;t add {row.title}</p>
      <button className="quiet" aria-label={`Try again, ${row.title}`} onClick={onRetry}>
        Try again
      </button>
    </li>
  );
}
