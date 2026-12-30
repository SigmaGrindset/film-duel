/** The sentences about the owner's taste, as the server wrote them. */
export function Taste({ lines }: { lines: string[] }) {
  if (lines.length === 0) {
    return <p className="notice">Nothing stands out yet. Sort and duel more films, and this page will say what you rank highest.</p>;
  }
  return (
    <ul className="taste">
      {lines.map((line, at) => (
        <li key={at}>{line}</li>
      ))}
    </ul>
  );
}
