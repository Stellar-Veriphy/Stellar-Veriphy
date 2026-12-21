import type { Metadata } from "next";

import { routeMetadataFor } from "@/config/routes";

/**
 * Route metadata for the certificate lookup page resolves from the route
 * registry (`frontend/config/routes.ts`) rather than inline literals, so the
 * browser-history title matches the documented source of truth.
 */
const { title: TITLE, description: DESCRIPTION } = routeMetadataFor("/certificate");

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function CertificateRouteLayout({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto max-w-3xl px-4 py-10">{children}</div>;
}
