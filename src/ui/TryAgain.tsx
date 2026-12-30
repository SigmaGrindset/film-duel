"use client";

import { useEffect } from "react";

// Replaces the offline page, so Back never returns to it, however often this is tried.
const openApp = () => window.location.replace("/");

/** Opens the app with a full load, so it sends the waiting answers: by a tap, or by itself when the browser says it is online again. */
export function TryAgain() {
  useEffect(() => {
    window.addEventListener("online", openApp);
    return () => window.removeEventListener("online", openApp);
  }, []);

  return (
    <button className="primary" onClick={openApp}>
      Try again
    </button>
  );
}
