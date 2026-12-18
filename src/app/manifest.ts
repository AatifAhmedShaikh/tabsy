import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Tabsy — Split the spend. Keep the friendship.",
    short_name: "Tabsy",
    description:
      "Shared expenses for friend groups and flatmates in India. Add, split, settle over UPI.",
    start_url: "/app",
    display: "standalone",
    background_color: "#F3F4F7",
    theme_color: "#FFB400",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    shortcuts: [
      {
        name: "Add expense",
        short_name: "Add expense",
        description: "Add an expense to your last group",
        url: "/app?add=1",
        icons: [{ src: "/icon-192.png", sizes: "192x192" }],
      },
    ],
  };
}
