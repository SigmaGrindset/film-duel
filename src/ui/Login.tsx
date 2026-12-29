"use client";

import { useSearchParams } from "next/navigation";
import { logInWithGoogle } from "@/client/login";
import { useLeaving } from "./use-leaving";

export function Login() {
  const { start, busy, failed } = useLeaving(logInWithGoogle, useSearchParams().has("error"));

  return (
    <main className="front">
      <div>
        <h1>Film Duel</h1>
        <p>Sort the films you have seen, duel them to find your favourites, and get suggestions for what to watch next.</p>
        {failed && <p className="oops" role="alert">The login didn&apos;t go through. Try again.</p>}
        <button className="primary" onClick={start} disabled={busy}>
          Log in with Google
        </button>
      </div>
    </main>
  );
}
