import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Admissions CRM",
    short_name: "Admissions",
    description: "Call leads, log outcomes and track admissions",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#ffffff",
    theme_color: "#3b4fd8",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/512-maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the home-screen icon.
    shortcuts: [
      { name: "My Day", url: "/my-day", icons: [{ src: "/icons/192", sizes: "192x192" }] },
      { name: "Leads", url: "/leads", icons: [{ src: "/icons/192", sizes: "192x192" }] },
    ],
  };
}
