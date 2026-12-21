import { computeConfidence } from "@stellarveriphy/shared/scoring";
import type { ProvenanceEventType, VerificationRecord } from "@stellarveriphy/shared/types";
import type { Metadata } from "next";
import Link from "next/link";

import { type AssetDetailTabItem,AssetDetailTabs } from "@/components/AssetDetailTabs";
import { AssetRecordStatePanel } from "@/components/AssetRecordStatePanel";
import { OwnershipTransferPanel } from "@/components/certificates/OwnershipTransferPanel";
import ConfidenceExplanation from "@/components/ConfidenceExplanation";
import ConfidenceScore from "@/components/ConfidenceScore";
import { CopyButton } from "@/components/CopyButton";
import StatusBadge from "@/components/StatusBadge";
import Breadcrumbs from "@/components/ui/Breadcrumbs";
import { ExpandableText } from "@/components/ui/ExpandableText";
import { VerificationResultSummary } from "@/components/verification/VerificationResultSummary";
import { type AssetRecordBlockedState,assetRecordStateMetadata } from "@/lib/asset-record-state";
import { lookupRecord } from "@/lib/sample-records";
import { parseVerificationUrlContext } from "@/lib/shareableUrl";

type Params = Promise<{ id: string }>;
type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>;

function describeStatus(status: string): string {
  return status.replace(/_/g, " ");
}

/**
 * Share-card metadata (#908).
 *
 * - Public proofs include the asset title and verification status so previews
 *   identify what was verified. They never include the creator address, content
 *   hash or attestation data.
 * - Auditor views (authenticated mode) carry more detail, so their previews are
 *   generic and the page is kept out of search indexes.
 * - Blocked lookup outcomes (missing / inaccessible / unavailable records) use
 *   the static state copy in `lib/asset-record-state.ts`: meaningful titles,
 *   privacy-safe descriptions, never indexed, and no identifier echo for
 *   restricted records.
 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}): Promise<Metadata> {
  const { id } = await params;
  const sParams = await searchParams;
  const context = parseVerificationUrlContext(sParams);
  const outcome = lookupRecord(id);

  if (outcome.state !== "available") {
    const state = outcome.state satisfies AssetRecordBlockedState;
    const stateMetadata = assetRecordStateMetadata(state);
    return {
      title: stateMetadata.title,
      description: stateMetadata.description,
      robots: stateMetadata.robots,
    };
  }

  const record: VerificationRecord = outcome.record;

  if (context.isAuthenticatedMode) {
    return {
      title: "[Auditor View] Verification record",
      description:
        "Authenticated verification record on StellarVeriphy. Sign in with an authorized role to view details.",
      robots: { index: false, follow: false },
    };
  }

  const statusLabel = describeStatus(String(record.status));
  return {
    title: `${record.title} · ${statusLabel}`,
    description: `Provenance verification for "${record.title}": status ${statusLabel}. Cryptographic proof published on StellarVeriphy.`,
    robots: { index: true, follow: true },
    openGraph: {
      title: `${record.title} · ${statusLabel}`,
      description: `Provenance verification for "${record.title}" on StellarVeriphy.`,
      siteName: "StellarVeriphy",
      type: "website",
    },
    twitter: { card: "summary" },
  };
}

const EVENT_LABELS: Record<ProvenanceEventType, string> = {
  manifest_created: "Manifest created",
  uploaded: "Content uploaded",
  verification_requested: "Verification requested",
  attestation_generated: "Secure enclave check completed",
  certificate_minted: "Certificate minted on Stellar",
  verification_failed: "Verification failed",
};

function formatDate(iso: string | number) {
  const date = typeof iso === "number" ? new Date(iso * 1000) : new Date(iso);
  return (
    date.toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }) + " UTC"
  );
}

function Section({
  title,
  children,
  emphasis = false,
  subdued = false,
}: {
  title: string;
  children: React.ReactNode;
  emphasis?: boolean;
  subdued?: boolean;
}) {
  const id = title.toLowerCase().replace(/\W+/g, "-");
  const sectionStyle = emphasis
    ? "border-indigo-200 bg-indigo-50/50 shadow-md dark:border-indigo-900 dark:bg-indigo-950/30"
    : subdued
      ? "border-slate-100 bg-slate-50/70 shadow-none dark:border-gray-800 dark:bg-gray-900/60"
      : "border-slate-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900";

  return (
    <section aria-labelledby={id} className={`rounded-xl border p-4 sm:p-5 ${sectionStyle}`}>
      <h2
        id={id}
        className={`font-semibold ${emphasis ? "text-xl text-indigo-950 dark:text-indigo-100" : subdued ? "text-base text-slate-600 dark:text-gray-300" : "text-lg dark:text-white"}`}
      >
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Field({
  label,
  children,
  mono,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <div className="py-2.5 sm:grid sm:grid-cols-3 sm:gap-4">
      <dt className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-gray-400">
        {label}
      </dt>
      <dd
        className={`mt-1 text-sm sm:col-span-2 sm:mt-0 ${mono ? "font-mono text-xs break-all" : ""} dark:text-gray-200`}
      >
        {children}
      </dd>
    </div>
  );
}

export default async function ShareableVerificationPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: SearchParams;
}) {
  const { id } = await params;
  const sParams = await searchParams;
  const { role, isAuthenticatedMode } = parseVerificationUrlContext(sParams);

  // Resolve the record by ID or partial content hash. Blocked outcomes
  // (missing / inaccessible / unavailable) render state messaging only.
  const outcome = lookupRecord(id);

  if (outcome.state !== "available") {
    return (
      <AssetRecordStatePanel
        state={outcome.state}
        retryHref={`/v/${encodeURIComponent(id)}`}
        identifier={id}
      />
    );
  }

  const record: VerificationRecord = outcome.record;
  const { manifest, cert, evidence, timeline } = record;
  const confidence = computeConfidence(record);

  // Each tab is shareable via ?tab=<id> (#906). Ownership only exists once minted.
  const tabs: AssetDetailTabItem[] = [
    {
      id: "evidence",
      label: "Evidence",
      content: (
        <Section title="Verification evidence" emphasis>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-indigo-100 pb-4 dark:border-indigo-900/60">
            <span className="text-sm font-medium text-slate-700 dark:text-gray-200">
              Confidence score
            </span>
            <ConfidenceScore result={confidence} size="lg" />
          </div>
          <div className="mt-4">
            <ConfidenceExplanation result={confidence} />
          </div>
          <dl className="mt-5 divide-y divide-indigo-100 border-t border-indigo-100 dark:divide-indigo-900/60 dark:border-indigo-900/60">
            {cert ? (
              <>
                <Field label="Certificate ID" mono>
                  <ExpandableText text={cert.id} label="certificate ID" mono maxChars={40} />
                </Field>
                <Field label="Minted Date">{formatDate(cert.timestamp)}</Field>
                <Field label="Storage Ref" mono>
                  <ExpandableText
                    text={cert.storageRef}
                    label="storage reference"
                    mono
                    maxChars={48}
                  />
                </Field>
              </>
            ) : (
              <div className="py-2 text-amber-600">Pending on-chain minting</div>
            )}
            {evidence && (
              <>
                <Field label="Attestation Enclave">{evidence.enclave}</Field>
                <Field label="Attestation Hash" mono>
                  <ExpandableText
                    text={evidence.attestationHash}
                    label="attestation hash"
                    mono
                    maxChars={48}
                  />
                </Field>
              </>
            )}
          </dl>
        </Section>
      ),
    },
    {
      id: "history",
      label: "History",
      content: (
        <Section title="Verification History & Timeline">
          {timeline.length > 0 ? (
            <ol className="relative border-l border-slate-200 pl-4 space-y-4 dark:border-gray-800">
              {timeline.map((evt, idx) => (
                <li key={idx} className="relative">
                  <div className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-indigo-600 ring-4 ring-white dark:ring-gray-900" />
                  <div className="text-xs text-slate-500">{formatDate(evt.timestamp)}</div>
                  <div className="text-sm font-semibold dark:text-white">
                    {EVENT_LABELS[evt.type] ?? evt.type}
                  </div>
                  {evt.detail && (
                    <div className="text-xs text-slate-600 dark:text-gray-400 mt-0.5">
                      {evt.detail}
                    </div>
                  )}
                  {evt.txHash && (
                    <div className="text-xs font-mono text-slate-400 mt-0.5 break-all">
                      Tx: {evt.txHash}
                    </div>
                  )}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-slate-500 dark:text-gray-400">
              {record.status === "pending"
                ? "Review updates will appear here after the independent verification service starts."
                : "No review history is available yet."}
            </p>
          )}
        </Section>
      ),
    },
    {
      id: "manifest",
      label: "Manifest",
      content: (
        <Section title="Asset Manifest & Provenance" subdued>
          <dl className="divide-y divide-slate-100 dark:divide-gray-800">
            <Field label="Original creator" mono>
              <span className="inline-flex max-w-full items-center gap-1">
                <span className="min-w-0 break-all">{manifest.creator}</span>
                <CopyButton text={manifest.creator} label="Copy creator wallet address" />
              </span>
            </Field>
            <Field label="Content Hash" mono>
              <ExpandableText text={manifest.contentHash} label="content hash" mono maxChars={48} />
            </Field>
            <Field label="Created At">{formatDate(manifest.timestamp)}</Field>
            {manifest.metadata?.device && <Field label="Device">{manifest.metadata.device}</Field>}
            {manifest.metadata?.location && (
              <Field label="Location">{manifest.metadata.location}</Field>
            )}
            {manifest.metadata?.aiModel && (
              <Field label="AI Model">{manifest.metadata.aiModel}</Field>
            )}
          </dl>
        </Section>
      ),
    },
    ...(cert
      ? [
          {
            id: "ownership",
            label: "Ownership",
            content: (
              <Section title="Ownership">
                <OwnershipTransferPanel
                  certificateId={record.id}
                  initialOwner={cert.owner ?? cert.creator}
                />
              </Section>
            ),
          },
        ]
      : []),
  ];

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Breadcrumbs
        items={[{ label: "Verify", href: "/verify" }, { label: "Verification result" }]}
      />
      {/* Contextual permissions banner */}
      <div
        className={`mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl p-4 border text-sm ${
          isAuthenticatedMode
            ? "border-purple-200 bg-purple-50 text-purple-900 dark:border-purple-900 dark:bg-purple-950/40 dark:text-purple-200"
            : "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200"
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="text-base">{isAuthenticatedMode ? "🔐" : "🌐"}</span>
          <div>
            <strong className="font-semibold">
              {isAuthenticatedMode ? "Authenticated Auditor View" : "Public Verification Proof"}
            </strong>
            <span className="ml-2 text-xs opacity-80">
              Role: <span className="capitalize font-mono font-medium">{role}</span>
            </span>
          </div>
        </div>
        <div className="text-xs">
          {isAuthenticatedMode
            ? "Full enclave attestation, cryptographic signatures and audit trail enabled."
            : "Cryptographically verified record shared for external client inspection."}
        </div>
      </div>

      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-slate-500">
            <span>{record.mediaType}</span>
            <span>•</span>
            <StatusBadge status={record.status} />
          </div>
          <h1 className="mt-1 text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
            {record.title}
          </h1>
          <p className="mt-1 text-sm text-slate-500">Created {formatDate(manifest.timestamp)}</p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            href={`/certificates/${record.id}`}
            className="rounded-lg border border-slate-300 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-gray-700 dark:text-gray-200"
          >
            View Certificate
          </Link>
          <Link
            href="/explore"
            className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-indigo-500"
          >
            Back to Explore
          </Link>
        </div>
      </header>

      {/* Outcome first: result, grouped evidence and next steps */}
      <div className="mt-6">
        <VerificationResultSummary
          status={record.status}
          confidence={confidence}
          hasCertificate={Boolean(cert)}
        />
      </div>

      {/* Grid: tabbed record detail plus supporting provenance sidebar */}
      <div className="mt-6 grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <AssetDetailTabs tabs={tabs} />
        </div>

        {/* Supporting details */}
        <div className="space-y-4">
          <Section title="Asset Manifest & Provenance" subdued>
            <dl className="divide-y divide-slate-100 dark:divide-gray-800">
              <Field label="Original creator" mono>
                <span className="inline-flex max-w-full items-center gap-1">
                  <span className="min-w-0 break-all">{manifest.creator}</span>
                  <CopyButton text={manifest.creator} label="Copy creator wallet address" />
                </span>
              </Field>
              <Field label="Content Hash" mono>
                {manifest.contentHash}
              </Field>
              <Field label="Created At">{formatDate(manifest.timestamp)}</Field>
              {manifest.metadata?.device && (
                <Field label="Device">{manifest.metadata.device}</Field>
              )}
              {manifest.metadata?.location && (
                <Field label="Location">{manifest.metadata.location}</Field>
              )}
              {manifest.metadata?.aiModel && (
                <Field label="AI Model">{manifest.metadata.aiModel}</Field>
              )}
            </dl>
          </Section>

          {cert && (
            <Section title="Ownership">
              <OwnershipTransferPanel
                certificateId={record.id}
                initialOwner={cert.owner ?? cert.creator}
              />
            </Section>
          )}
        </div>
      </div>
    </main>
  );
}
