/**
 * Unit tests for the static route metadata registry (`config/routes.ts`).
 *
 * The registry is the documented source of truth for page titles and route
 * metadata (see docs/route-metadata.md); these checks keep it coherent and
 * keep the sitemap derived from it rather than drifting.
 */

import sitemap from "@/app/sitemap";
import { SITE_NAME } from "@/config/app";
import {
  getRouteMetadata,
  resolveRouteTitle,
  ROUTE_METADATA,
  routeMetadataFor,
  sitemapRoutes,
  UNKNOWN_ROUTE_METADATA,
  withSiteTitleSuffix,
} from "@/config/routes";

describe("ROUTE_METADATA registry", () => {
  it("registers the core public routes", () => {
    const paths = new Set(ROUTE_METADATA.map((route) => route.path));
    for (const required of [
      "/",
      "/verify",
      "/certificates",
      "/certificate",
      "/builder",
      "/manifest",
      "/batch-verification",
      "/comparison",
      "/tools",
      "/registry/trust",
      "/docs",
      "/privacy",
      "/report-issue",
    ]) {
      expect(paths.has(required)).toBe(true);
    }
  });

  it("keeps paths unique and non-dynamic", () => {
    const paths = ROUTE_METADATA.map((route) => route.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      expect(path.startsWith("/")).toBe(true);
      expect(path.includes("[")).toBe(false);
    }
  });

  it("gives every route a title fragment and a description", () => {
    for (const route of ROUTE_METADATA) {
      expect(route.title.length).toBeGreaterThan(0);
      expect(route.description.length).toBeGreaterThan(0);
    }
  });

  it("keeps the site name and separator out of title fragments", () => {
    for (const route of ROUTE_METADATA) {
      expect(route.title).not.toContain(SITE_NAME);
      expect(route.title).not.toContain("|");
      expect(route.title).not.toContain("·");
    }
  });

  it("advertises only registry entries that declare a sitemap priority", () => {
    const advertised = sitemapRoutes().map((route) => route.path);
    const expected = ROUTE_METADATA.filter((route) => route.priority !== undefined).map(
      (route) => route.path
    );
    expect(advertised).toEqual(expected);
    expect(advertised).not.toContain("/dashboard");
    expect(advertised).not.toContain("/settings");
  });
});

describe("route metadata resolution", () => {
  it("resolves registered paths to their entry", () => {
    const verify = getRouteMetadata("/verify");
    expect(verify?.title).toBe("Verify content");
    expect(routeMetadataFor("/verify").robots).toBeUndefined();
  });

  it("falls back to the documented unknown-route metadata", () => {
    expect(getRouteMetadata("/not/a/route")).toBeNull();
    expect(resolveRouteTitle("/not/a/route")).toBe(UNKNOWN_ROUTE_METADATA.title);
    expect(resolveRouteTitle("/not/a/route")).toBe("Page not found");

    const fallback = routeMetadataFor("/not/a/route");
    expect(fallback.title).toBe(UNKNOWN_ROUTE_METADATA.title);
    expect(fallback.description).toBe(UNKNOWN_ROUTE_METADATA.description);
    expect(fallback.robots).toEqual({ index: false, follow: false });
  });

  it("builds full titles through the site template helper", () => {
    expect(withSiteTitleSuffix("Verify content")).toBe(`Verify content | ${SITE_NAME}`);
  });
});

describe("sitemap derives from the registry", () => {
  it("advertises exactly the registry entries with a priority", () => {
    const urls = sitemap().map((entry) => new URL(entry.url).pathname);
    expect(urls).toEqual(sitemapRoutes().map((route) => route.path));
    for (const entry of sitemap()) {
      expect(entry.priority).toBeGreaterThan(0);
      expect(entry.changeFrequency).toBeDefined();
    }
  });
});
