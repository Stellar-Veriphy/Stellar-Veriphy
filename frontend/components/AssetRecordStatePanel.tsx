/**
 * AssetRecordStatePanel.tsx
 *
 * Route-level panel for asset verification records that cannot be displayed:
 * missing (no record), inaccessible (restricted record) and unavailable
 * (temporarily unreadable record).
 *
 * All messaging comes from the static copy table in
 * `frontend/lib/asset-record-state.ts`, so blocked states never render record
 * fields (creator, hashes, attestations) or server error text. Recovery
 * links give every state a way forward; the unavailable state additionally
 * offers a retry of the current route when `retryHref` is provided.
 */

import Link from "next/link";

import { ASSET_RECORD_STATE_COPY, type AssetRecordBlockedState } from "@/lib/asset-record-state";

const ICONS: Record<AssetRecordBlockedState, string> = {
  missing: "🔍",
  inaccessible: "🔒",
  unavailable: "🛰️",
};

const TONES: Record<AssetRecordBlockedState, string> = {
  missing:
    "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100",
  inaccessible:
    "border-purple-200 bg-purple-50 text-purple-900 dark:border-purple-900 dark:bg-purple-950/40 dark:text-purple-100",
  unavailable:
    "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100",
};

const ICON_TONES: Record<AssetRecordBlockedState, string> = {
  missing: "bg-amber-100 text-amber-600 dark:bg-amber-950/60 dark:text-amber-300",
  inaccessible: "bg-purple-100 text-purple-600 dark:bg-purple-950/60 dark:text-purple-300",
  unavailable: "bg-sky-100 text-sky-600 dark:bg-sky-950/60 dark:text-sky-300",
};

export interface AssetRecordStatePanelProps {
  state: AssetRecordBlockedState;
  /** Route to reload for the "Try again" recovery action. */
  retryHref?: string;
  /** User-supplied identifier; only echoed for the `missing` state. */
  identifier?: string;
}

export function AssetRecordStatePanel({
  state,
  retryHref,
  identifier,
}: AssetRecordStatePanelProps) {
  const copy = ASSET_RECORD_STATE_COPY[state];

  return (
    <main className="mx-auto max-w-3xl px-4 py-16 text-center">
      <div
        data-testid="asset-record-state"
        data-state={state}
        className={`rounded-2xl border p-8 shadow-sm ${TONES[state]}`}
      >
        <div
          aria-hidden="true"
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl ${ICON_TONES[state]}`}
        >
          {ICONS[state]}
        </div>
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{copy.heading}</h1>
        <p className="mx-auto mt-2 max-w-xl text-sm opacity-90">{copy.message}</p>

        {copy.includeIdentifier && identifier && (
          <p className="mt-3 break-all text-xs opacity-80">
            Identifier checked: <span className="font-mono">{identifier}</span>
          </p>
        )}

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {state === "unavailable" && retryHref && (
            <Link
              href={retryHref}
              className="min-h-11 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-slate-700 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              Try again
            </Link>
          )}
          {copy.actions.map((action) => (
            <Link
              key={`${action.href}:${action.label}`}
              href={action.href}
              className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
            >
              {action.label}
            </Link>
          ))}
        </div>
      </div>
    </main>
  );
}

export default AssetRecordStatePanel;
