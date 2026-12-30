"use client";

import { useEffect } from "react";

/** Renders nothing. When the browser says it is online again, it opens the app and replaces this page, so Back does not return here. */
export function BackOnline() {
  useEffect(() => {
    const go = () => window.location.replace("/");
    window.addEventListener("online", go);
    return () => window.removeEventListener("online", go);
  }, []);
  return null;
}
