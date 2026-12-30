import Link from "next/link";

/** The way to "Add a film", in the top row of the screens that have it. The link is taller than its box, so it is easy to tap. */
export function AddLink({ href }: { href: string }) {
  return (
    <Link className="add-top" href={href}>
      <span>Add a film</span>
    </Link>
  );
}
