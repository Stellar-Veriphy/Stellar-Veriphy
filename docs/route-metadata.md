# Route metadata (frontend)

`frontend/config/routes.ts` is the single source of truth for static route
metadata in the Next.js App Router under `frontend/app`. This document defines
what lives there, how pages consume it, and what a route change must update.

## What the registry contains

Each entry in `ROUTE_METADATA` records, for one static route:

| Field                         | Purpose                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------- |
| `path`                        | Absolute route path. Dynamic segments (`/v/[id]`, `/certificates/[id]`) are not registered.   |
| `title`                       | Title fragment. The root layout template renders it as `<fragment> \| StellarVeriphy`.        |
| `description`                 | Short, user-facing description used for page metadata and share cards.                        |
| `changeFrequency`, `priority` | Sitemap hints. Omitted for app-only routes (dashboard, settings) that must not be advertised. |

Titles are fragments only: entries must not embed the site name or a
separator, because the root layout metadata template appends
` | StellarVeriphy` itself. Keeping the suffix in one place is what makes
browser-history entries consistent across routes.

## Consumers

- **Sitemap.** `frontend/app/sitemap.ts` derives its whole route list from
  `sitemapRoutes()` in the registry. The sitemap cannot drift from the
  registry; routes without a `priority` are excluded by design.
- **Static route layouts/pages.** Layouts such as
  `frontend/app/verify/layout.tsx`, `frontend/app/certificates/layout.tsx` and
  `frontend/app/certificate/layout.tsx` resolve their `metadata` export through
  `routeMetadataFor(path)` instead of inline title/description literals. New
  static routes should follow the same pattern.
- **Unknown routes.** `frontend/app/not-found.tsx` exports metadata built from
  `UNKNOWN_ROUTE_METADATA`: the meaningful title "Page not found" and a safe,
  generic description that echoes nothing from the requested URL. Unknown
  routes are marked `noindex, nofollow`.
- **Dynamic record routes.** `/v/[id]` and `/certificates/[id]` own
  `generateMetadata` implementations. Available records build titles from the
  resolved record; blocked lookup states (missing, inaccessible, unavailable)
  use the static copy in `frontend/lib/asset-record-state.ts`.

## Change policy

Adding, renaming, retitling or deleting a route requires, in the same change:

1. Update the entry in `frontend/config/routes.ts` (add the path if missing).
2. Ensure the route's layout or page consumes `routeMetadataFor(path)` for its
   `metadata`/`generateMetadata` export.
3. Update this document if the conventions above change.

`frontend/lib/__tests__/routeMetadata.test.ts` enforces the registry: paths are
unique, every entry carries a non-empty title and description, no title embeds
the site name or separator, and the sitemap's advertised set equals the
registry entries that declare a priority.
