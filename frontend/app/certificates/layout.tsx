import type { Metadata } from "next";

import { routeMetadataFor } from "@/config/routes";

const { title: TITLE, description: DESCRIPTION } = routeMetadataFor("/certificates");

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

export default function CertificatesLayout({ children }: { children: React.ReactNode }) {
  return <div dir="rtl">{children}</div>;
}
