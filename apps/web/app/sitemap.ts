import type { MetadataRoute } from "next";

const base = "https://fixmap.aryam.me";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/docs", "/evidence", "/changelog"].map((path) => ({
    url: `${base}${path}`,
  }));
}
