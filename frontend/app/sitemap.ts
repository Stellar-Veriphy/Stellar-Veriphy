import type { MetadataRoute } from "next";

import { SITE_URL } from "@/config/app";
import { sitemapRoutes } from "@/config/routes";

/**
 * The sitemap is derived from `frontend/config/routes.ts`, the documented
 * source of truth for static route metadata. Adding or retitling a route
 * therefore updates the sitemap in the same change; routes without a sitemap
 * priority (dashboard, settings, …) are intentionally not advertised.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_URL.replace(/\/$/, "");
  const lastModified = new Date();

  return sitemapRoutes().map((route) => ({
    url: `${baseUrl}${route.path}`,
    lastModified,
    changeFrequency: route.changeFrequency,
    priority: route.priority,
  }));
}
