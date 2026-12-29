import { headers } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { visitor } from "@/server/owner";
import { Frame } from "./Frame";
import { Login } from "./Login";
import { NotInvited } from "./NotInvited";
import type { TabId } from "./Tabs";

/**
 * Every page goes through here. It shows the frame at once, then the page for the owner, "Not invited yet" for a
 * stranger and the login for nobody. The page's own content is only built for the owner.
 */
export function Door({ tab, children }: { tab?: TabId; children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <Frame current={tab}>
          <p className="notice" role="status">Opening your films</p>
        </Frame>
      }
    >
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
