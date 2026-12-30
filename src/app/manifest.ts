import type { MetadataRoute } from "next";
import { darkBar as colour } from "@/client/theme";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Film Duel",
    short_name: "Film Duel",
    description: "Sort the films you have seen, duel them and find what to watch next.",
    start_url: "/",
    display: "standalone",
    lang: "en",
    background_color: colour,
    theme_color: colour,
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
