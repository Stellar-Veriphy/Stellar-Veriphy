import type { Metadata } from "next";

import Breadcrumbs from "@/components/ui/Breadcrumbs";
import { routeMetadataFor } from "@/config/routes";
import { SkipLinks } from "@/utils/accessibility";

/**
 * Route metadata resolves from the documented source of truth in
 * `frontend/config/routes.ts` so the browser-history title for /verify cannot
 * drift from the route registry (see docs/route-metadata.md).
 */
const { title: TITLE, description: DESCRIPTION } = routeMetadataFor("/verify");

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function VerifyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div dir="rtl">
      <SkipLinks
        links={[
          { href: "#verification-main", label: "Skip to verification content" },
          { href: "#verification-navigation", label: "Skip to verification navigation" },
        ]}
      />
      <div className="mx-auto max-w-5xl px-4 pt-2">
        <Breadcrumbs items={[{ label: "Verify", href: "/verify" }, { label: "Verification" }]} />
      </div>
      {children}
    </div>
  );
}
