import { VERIFICATION_ACTIONS } from "@/lib/verificationErrors";

/**
 * Finished verifications by result and category (#1124), exposed on /metrics.
 *
 * Both labels come from fixed lists. Never add job IDs, hashes, creators, file
 * names or error messages: dashboard data must not describe records or people.
 */

type ErrorCode = keyof typeof VERIFICATION_ACTIONS;
type FailureClass = "service_fault" | "verification_outcome";

/** A "service_fault" is ours to fix; a "verification_outcome" is a correct "no". */
export const RESULT_CLASSES: Record<ErrorCode, FailureClass | null> = {
  INVALID_INPUT: "verification_outcome",
  ACCESS_DENIED: "verification_outcome",
  VERIFICATION_REJECTED: "verification_outcome",
  PROVIDER_TIMEOUT: "service_fault",
  PROVIDER_UNAVAILABLE: "service_fault",
  PROVIDER_INVALID_RESPONSE: "service_fault",
  CONFIGURATION_ERROR: "service_fault",
  INTERNAL_ERROR: "service_fault",
  CANCELLED: null,
};

const seriesKey = (result: string, category: string) => `result="${result}",category="${category}"`;

const SUCCESS_KEY = seriesKey("succeeded", "none");

const store = globalThis as typeof globalThis & {
  __stellarVeriphyVerificationResults?: Map<string, number>;
};

// Every series starts at zero so the first failure of a kind is visible to increase().
const counts = (store.__stellarVeriphyVerificationResults ??= new Map([
  [SUCCESS_KEY, 0],
  ...Object.entries(RESULT_CLASSES).flatMap(([code, result]) =>
    result ? [[seriesKey(result, code.toLowerCase()), 0] as [string, number]] : []
  ),
]));

function increment(key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

export function recordVerificationSuccess(): void {
  increment(SUCCESS_KEY);
}

/** Unknown codes count as internal errors, so no caller input becomes a label. */
export function recordVerificationFailure(code: string): void {
  const safe: ErrorCode = Object.hasOwn(RESULT_CLASSES, code)
    ? (code as ErrorCode)
    : "INTERNAL_ERROR";
  const result = RESULT_CLASSES[safe];
  if (result) increment(seriesKey(result, safe.toLowerCase()));
}

/** Prometheus exposition lines. */
export function verificationResultMetrics(): string[] {
  return [
    "# HELP sv_verification_results_total Finished verifications by result and category",
    "# TYPE sv_verification_results_total counter",
    ...[...counts].map(([labels, value]) => `sv_verification_results_total{${labels}} ${value}`),
  ];
}
