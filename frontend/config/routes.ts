/**
 * routes.ts
 *
 * Single, documented source of truth for static route metadata: the page
 * titles, descriptions and sitemap hints for every non-dynamic route under
 * `frontend/app`.
 *
 * Consumers
 * ──────────
 * - `frontend/app/sitemap.ts` derives its full route list from this module, so
 *   the sitemap can never drift from the route registry.
 * - Route layouts and pages that export Next.js `metadata` resolve their
 *   title/description through `routeMetadataFor(path)` instead of inline
 *   literals, so browser history entries and share cards stay consistent.
 * - `frontend/app/not-found.tsx` uses `UNKNOWN_ROUTE_METADATA` so unknown
 *   routes get a meaningful title and a safe, generic fallback description.
 *
 * Conventions
 * ────────────
 * - Titles are fragments only. The root layout metadata template renders
 *   them as `<fragment> | StellarVeriphy`, so entries must NOT embed the site
 *   name or separator themselves.
 * - Dynamic routes (`/v/[id]`, `/certificates/[id]`, …) are excluded; they own
 *   `generateMetadata` implementations that build titles from the resolved
 *   record or, for blocked lookup states, from
 *   `frontend/lib/asset-record-state.ts`.
 * - Entries with `priority` are included in the sitemap; app-only routes
 *   (dashboard, settings, admin) omit it and are therefore not advertised.
 *
 * Change policy
 * ─────────────
 * Adding, renaming or retitling a route requires updating this registry and
 * `docs/route-metadata.md` in the same change. `frontend/lib/__tests__/routeMetadata.test.ts`
 * fails when the registry and the sitemap drift apart, when titles/descriptions
 * are missing, or when an entry leaks the site name into its own title.
 *
 * @module config/routes
 */

import { SITE_DESCRIPTION, SITE_NAME } from "./app";

export type RouteChangeFrequency =
  "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";

export interface RouteMetadataEntry {
  /** Absolute route path beginning with `/`. Dynamic segments are not allowed here. */
  readonly path: string;
  /** Title fragment; the root layout appends ` | StellarVeriphy`. */
  readonly title: string;
  /** Short, user-facing description used for metadata and share cards. */
  readonly description: string;
  /** Sitemap hint; omit for app-only routes that must not be advertised. */
  readonly changeFrequency?: RouteChangeFrequency;
  /** Sitemap priority; omit for app-only routes. */
  readonly priority?: number;
}

/** Registry of every static route's metadata. Keep alphabetically grouped as below. */
export const ROUTE_METADATA: readonly RouteMetadataEntry[] = [
  {
    path: "/",
    title: "Verify media provenance on Stellar",
    description: SITE_DESCRIPTION,
    changeFrequency: "weekly",
    priority: 1,
  },
  {
    path: "/batch-verification",
    title: "Batch verification",
    description:
      "Verify multiple assets and manifests simultaneously and track every result in one run.",
    changeFrequency: "weekly",
    priority: 0.8,
  },
  {
    path: "/blog",
    title: "Blog",
    description: "Product updates and long-form notes about provenance on Stellar.",
    changeFrequency: "weekly",
    priority: 0.5,
  },
  {
    path: "/builder",
    title: "Manifest builder",
    description: "Generate compliant C2PA and Stellar metadata manifests.",
    changeFrequency: "weekly",
    priority: 0.8,
  },
  {
    path: "/certificate",
    title: "Verify a certificate",
    description: "Look up a provenance certificate by its on-chain ID or verification code.",
    changeFrequency: "weekly",
    priority: 0.7,
  },
  {
    path: "/certificates",
    title: "Certificate explorer",
    description:
      "Search and filter provenance certificates by status, creator, level, and date range. Export results as JSON or CSV.",
    changeFrequency: "daily",
    priority: 0.75,
  },
  {
    path: "/community",
    title: "Community",
    description: "Community forum threads, guidelines, and moderation notices.",
    changeFrequency: "weekly",
    priority: 0.5,
  },
  {
    path: "/comparison",
    title: "Certificate comparison",
    description: "Compare provenance certificates side-by-side.",
    changeFrequency: "weekly",
    priority: 0.75,
  },
  {
    path: "/creator/upload-content",
    title: "Upload content",
    description: "Submit media and its manifest for verification.",
    changeFrequency: "monthly",
    priority: 0.65,
  },
  {
    path: "/creator/upload-content/manifest-step",
    title: "Manifest step",
    description: "Attach the manifest for the content being uploaded.",
    changeFrequency: "monthly",
    priority: 0.5,
  },
  {
    path: "/creator/upload-content/media-input",
    title: "Media input",
    description: "Select the media file to upload for verification.",
    changeFrequency: "monthly",
    priority: 0.5,
  },
  {
    path: "/creator/upload-content/review",
    title: "Review upload",
    description: "Review the upload and manifest before submitting for verification.",
    changeFrequency: "monthly",
    priority: 0.5,
  },
  {
    path: "/dashboard",
    title: "Dashboard",
    description: "Your verification activity, certificates, and account overview.",
  },
  {
    path: "/docs",
    title: "Documentation",
    description: "Architecture guides, Soroban contract specs, and tutorials.",
    changeFrequency: "monthly",
    priority: 0.65,
  },
  {
    path: "/explore",
    title: "Explore verified content",
    description: "Browse publicly verified media and their provenance records.",
    changeFrequency: "daily",
    priority: 0.7,
  },
  {
    path: "/features-showcase",
    title: "Feature showcase",
    description: "A guided tour of StellarVeriphy's verification features.",
    changeFrequency: "monthly",
    priority: 0.45,
  },
  {
    path: "/gallery",
    title: "Gallery",
    description: "Visual gallery of verified media and their certificates.",
    changeFrequency: "weekly",
    priority: 0.5,
  },
  {
    path: "/learn",
    title: "Learn",
    description: "Explainers for provenance, verification, and the Stellar ecosystem.",
    changeFrequency: "monthly",
    priority: 0.5,
  },
  {
    path: "/manifest",
    title: "Manifest reference",
    description: "Manifest schema reference and worked examples for provenance metadata.",
    changeFrequency: "weekly",
    priority: 0.85,
  },
  {
    path: "/metrics",
    title: "Platform metrics",
    description: "Verification volume, latency, and provider health metrics.",
    changeFrequency: "daily",
    priority: 0.5,
  },
  {
    path: "/offline",
    title: "Offline",
    description: "You are offline. Cached verification results remain available.",
    changeFrequency: "yearly",
    priority: 0.2,
  },
  {
    path: "/oracles",
    title: "Oracles",
    description: "Oracle providers powering StellarVeriphy verification.",
    changeFrequency: "weekly",
    priority: 0.5,
  },
  {
    path: "/privacy",
    title: "Privacy",
    description: "How StellarVeriphy handles data, verification records, and retention.",
    changeFrequency: "yearly",
    priority: 0.4,
  },
  {
    path: "/provenance",
    title: "Provenance",
    description: "How cryptographic provenance anchors are created and verified.",
    changeFrequency: "monthly",
    priority: 0.55,
  },
  {
    path: "/registry/trust",
    title: "Trust registry",
    description: "Trusted TEE hashes, oracle providers, and registry governance.",
    changeFrequency: "daily",
    priority: 0.7,
  },
  {
    path: "/report-issue",
    title: "Report an issue",
    description: "Report a verification problem, disputed provenance, or a bug.",
    changeFrequency: "yearly",
    priority: 0.35,
  },
  {
    path: "/settings",
    title: "Settings",
    description: "Account, notification, and application preferences.",
  },
  {
    path: "/timeline-view",
    title: "Timeline view",
    description: "Inspect verification timelines across records.",
    changeFrequency: "monthly",
    priority: 0.45,
  },
  {
    path: "/tools",
    title: "Developer tools",
    description: "Explore hash calculators, signature verifiers, and API keys.",
    changeFrequency: "weekly",
    priority: 0.75,
  },
  {
    path: "/tools/api-keys",
    title: "API keys",
    description: "Manage API keys for programmatic verification.",
    changeFrequency: "monthly",
    priority: 0.55,
  },
  {
    path: "/tools/audit-logs",
    title: "Audit logs",
    description: "Review verification and moderation audit trails.",
    changeFrequency: "monthly",
    priority: 0.55,
  },
  {
    path: "/tools/compliance-audit",
    title: "Compliance audit",
    description: "Run compliance audits over verified records.",
    changeFrequency: "monthly",
    priority: 0.55,
  },
  {
    path: "/tools/hash-calculator",
    title: "Hash calculator",
    description: "Compute SHA-256 content hashes for verification.",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/tools/manifest-editor",
    title: "Manifest editor",
    description: "Edit and validate provenance manifests.",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/tools/signature-verifier",
    title: "Signature verifier",
    description: "Verify signatures over manifests and attestations.",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/transactions",
    title: "Transactions",
    description: "On-chain certificate and verification transactions.",
    changeFrequency: "weekly",
    priority: 0.65,
  },
  {
    path: "/verification-history",
    title: "Verification history",
    description: "Your past verification requests and their outcomes.",
  },
  {
    path: "/verify",
    title: "Verify content",
    description:
      "Upload media and cryptographically verify its authenticity and provenance on the Stellar blockchain.",
    changeFrequency: "weekly",
    priority: 0.9,
  },
];

/** Metadata used for any route that is not in the registry (unknown routes). */
export const UNKNOWN_ROUTE_METADATA: Readonly<Pick<RouteMetadataEntry, "title" | "description">> = {
  title: "Page not found",
  description:
    "The page you requested does not exist on StellarVeriphy. Use the links below to reach the verification tools, the certificate explorer, or the home page.",
};

/** Exact-match lookup for a registered route. Returns null for unknown paths. */
export function getRouteMetadata(path: string): RouteMetadataEntry | null {
  return ROUTE_METADATA.find((route) => route.path === path) ?? null;
}

/** Title fragment for a path, falling back to the unknown-route title. */
export function resolveRouteTitle(path: string): string {
  return getRouteMetadata(path)?.title ?? UNKNOWN_ROUTE_METADATA.title;
}

export interface ResolvedRouteMetadata {
  title: string;
  description: string;
  /** Present only for unknown routes so fallback pages stay out of indexes. */
  robots?: { index: false; follow: false };
}

/**
 * Resolves shareable/browser-history metadata for a static route. Known routes
 * get their registry title/description; unknown routes get the meaningful
 * fallback title plus a safe, generic description and a no-index rule.
 */
export function routeMetadataFor(path: string): ResolvedRouteMetadata {
  const entry = getRouteMetadata(path);
  if (!entry) {
    return {
      title: UNKNOWN_ROUTE_METADATA.title,
      description: UNKNOWN_ROUTE_METADATA.description,
      robots: { index: false, follow: false },
    };
  }
  return { title: entry.title, description: entry.description };
}

/** Entries advertised in the sitemap (those that declare a priority). */
export function sitemapRoutes(): readonly RouteMetadataEntry[] {
  return ROUTE_METADATA.filter((route) => route.priority !== undefined);
}

/** Renders `<fragment> | <site name>` for callers that build full titles. */
export function withSiteTitleSuffix(fragment: string): string {
  return `${fragment} | ${SITE_NAME}`;
}
