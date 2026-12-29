"use client";

import { logInWithGoogle, logOut } from "@/client/login";
import { useLeaving } from "./use-leaving";

const switchAccount = async () => (await logOut()) && (await logInWithGoogle());

export function NotInvited({ email }: { email: string }) {
  const { start, busy, failed } = useLeaving(switchAccount);

  return (
    <main className="front">
      <div>
        <h1>Not invited yet</h1>
        <p>You&apos;re logged in as {email}, but this account can&apos;t use this app.</p>
        {failed && <p className="oops" role="alert">That didn&apos;t go through. Try again.</p>}
        <button className="primary" onClick={start} disabled={busy}>
          Use another account
        </button>
      </div>
    </main>
  );
}
