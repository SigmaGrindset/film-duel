"use client";

import { usePathname } from "next/navigation";
import { Frame } from "./Frame";
import { tabFor } from "./Tabs";

/** The frame with a short note, while the login is checked. The layout doesn't know the page, so the tab comes from the address. */
export function Opening() {
  const pathname = usePathname();
  return (
    <Frame current={tabFor(pathname)}>
      <p className="notice" role="status">Opening your films</p>
    </Frame>
  );
}
