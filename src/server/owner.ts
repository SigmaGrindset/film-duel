import { getAuth } from "./auth";

type Session = { user: { email: string; emailVerified: boolean } } | null;
const verifiedEmail = (session: Session) => (session?.user.emailVerified ? session.user.email.toLowerCase() : null);

// An unset or empty OWNER_EMAIL lets nobody in.
const isOwner = (email: string) => !!process.env.OWNER_EMAIL && email === process.env.OWNER_EMAIL.toLowerCase();

export type Visitor = { kind: "owner" | "stranger"; email: string } | { kind: "nobody" };

/**
 * Who is looking at a page: the owner, someone logged in who isn't, or nobody. Pages can't set cookies, so this leaves
 * the session alone. Renewing it here would stop the next save from renewing the cookie.
 */
export async function visitor(headers: Headers): Promise<Visitor> {
  const email = verifiedEmail(await getAuth().api.getSession({ headers, query: { disableRefresh: true } }));
  if (!email) return { kind: "nobody" };
  return { kind: isOwner(email) ? "owner" : "stranger", email };
}

const reply = (status: number, body: unknown) => {
  const headers = { "cache-control": "private, no-store" };
  // A 204 must have no body.
  return status === 204 ? new Response(null, { status, headers }) : Response.json(body, { status, headers });
};

/** Runs a request for the logged-in owner and keeps them logged in. Anyone else gets 401 (not logged in) or 403 (not the owner). */
export async function asOwner(
  request: Request,
  work: (email: string) => Promise<{ status: number; body?: unknown }>,
): Promise<Response> {
  // The request is read before the database is opened. Next builds a route as static unless it sees it read the request
  // first, and then fails on the missing database. Answers depend on who asks, so this route must always run per request.
  const requestHeaders = request.headers;
  const { headers, response: session } = await getAuth().api.getSession({ headers: requestHeaders, returnHeaders: true });
  const email = verifiedEmail(session);
  let response: Response;
  if (!email) response = reply(401, { error: "Not logged in" });
  else if (!isOwner(email)) response = reply(403, { error: "Not allowed" });
  else {
    const done = await work(email);
    response = reply(done.status, done.body);
  }
  for (const cookie of headers.getSetCookie()) response.headers.append("set-cookie", cookie);
  return response;
}

export const badRequest = { status: 400, body: { error: "Bad request" } };
