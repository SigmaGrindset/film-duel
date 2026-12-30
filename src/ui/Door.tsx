import { headers } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { visitor } from "@/server/owner";
import { Login } from "./Login";
import { NotInvited } from "./NotInvited";
import { Opening } from "./Opening";

/**
 * Every page goes through here, from the layout. It shows the frame at once, then the page for the owner, "Not invited yet"
 * for a stranger and the login for nobody. The page's own content is only built for the owner.
 */
export function Door({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<Opening />}>
      <Guard>{children}</Guard>
    </Suspense>
  );
}

async function Guard({ children }: { children: ReactNode }) {
  const who = await visitor(await headers());
  if (who.kind === "nobody") return <Login />;
  if (who.kind === "stranger") return <NotInvited email={who.email} />;
  return children;
}
