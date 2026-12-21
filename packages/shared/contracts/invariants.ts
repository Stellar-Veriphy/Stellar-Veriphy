/**
 * Verification-result invariants shared by the backend (producer), the
 * frontend (consumer) and the contract tests.
 *
 * These rules describe which response variant a verification result belongs
 * to, so clients never have to guess from status strings alone:
 *
 * - `success`  — a `certified` view that carries a `result` object.
 * - `failure`  — a `failed` view that carries a structured `failure` and/or
 *                an `error` message.
 * - `cancelled`— a `cancelled` view that carries `cancelledAt`.
 *
 * A terminal status without its companion payload violates the documented
 * contract (see `docs/api/verification-results.md`); `verificationResultVariant`
 * returns `null` in that case instead of guessing a variant.
 */

import type { VerificationJobView, VerificationStatus } from "../types";

/** Statuses that never change again; their result payloads are final. */
export const VERIFICATION_TERMINAL_STATUSES: readonly VerificationStatus[] = [
  "certified",
  "failed",
  "cancelled",
];

export type VerificationResultVariant = "success" | "failure" | "cancelled";

export function isTerminalVerificationStatus(status: VerificationStatus): boolean {
  return VERIFICATION_TERMINAL_STATUSES.includes(status);
}

/** View subset the variant rule needs; tests pass fixtures, servers pass views. */
export type VerificationResultViewLike = Pick<
  VerificationJobView,
  "status" | "result" | "failure" | "error" | "cancelledAt"
>;

/**
 * Derives the documented response variant for a verification result view.
 * Returns `null` when the view is non-terminal or a terminal status is
 * missing the payload that documents its outcome.
 */
export function verificationResultVariant(
  view: VerificationResultViewLike,
): VerificationResultVariant | null {
  switch (view.status) {
    case "certified":
      return view.result ? "success" : null;
    case "failed":
      return view.failure !== undefined || view.error !== undefined ? "failure" : null;
    case "cancelled":
      return view.cancelledAt !== undefined ? "cancelled" : null;
    default:
      return null;
  }
}
