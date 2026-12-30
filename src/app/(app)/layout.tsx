import type { ReactNode } from "react";
import { Door } from "@/ui/Door";

/**
 * Every page behind the login. The login is checked here, once per full page load, so a tap on a tab does not check it
 * again. After that the API refuses an ended login or a stranger, and the browser goes to the login (see `call` in
 * client/api.ts). That is safe because the pages hold no film data: it all comes from the API.
 * A page that reads data on the server itself must check who is asking (`visitor` in server/owner.ts).
 */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <Door>{children}</Door>;
}
