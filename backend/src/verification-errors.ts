/** Public contract v1. Never expose provider messages, URLs, stacks, or credentials. */
export const VERIFICATION_ERRORS = {
  INVALID_INPUT: { category: "input", retryable: false, message: "Verification input is invalid.", action: "Check the file and manifest, then submit again." },
  ACCESS_DENIED: { category: "permission", retryable: false, message: "Verification is not permitted.", action: "Request verification access from an administrator." },
  PROVIDER_TIMEOUT: { category: "provider", retryable: true, message: "The provider timed out.", action: "Try again later." },
  PROVIDER_UNAVAILABLE: { category: "provider", retryable: true, message: "The provider is unavailable.", action: "Try again later or contact support." },
  PROVIDER_INVALID_RESPONSE: { category: "provider", retryable: false, message: "The provider response could not be verified.", action: "Contact support with the verification ID." },
  CONFIGURATION_ERROR: { category: "configuration", retryable: false, message: "Verification is temporarily misconfigured.", action: "Contact an administrator with the verification ID." },
  VERIFICATION_REJECTED: { category: "verification", retryable: false, message: "The content did not pass verification.", action: "Review the content and supporting evidence." },
  CANCELLED: { category: "cancellation", retryable: false, message: "Verification was cancelled.", action: "Submit a new verification if needed." },
  INTERNAL_ERROR: { category: "internal", retryable: false, message: "Verification could not be completed.", action: "Contact support with the verification ID." },
} as const;
export type VerificationErrorCode = keyof typeof VERIFICATION_ERRORS;

export interface VerificationErrorResponse {
  version: 1;
  code: VerificationErrorCode;
  category: string;
  retryable: boolean;
  message: string;
  action: string;
  /** Non-sensitive correlation identifier populated by the HTTP layer. */
  requestId?: string;
}

/**
 * Splits failures for monitoring: a "service_fault" is ours to fix, a "verification_outcome" is the
 * service working correctly and saying no. Cancellation is neither and is not counted.
 */
export const VERIFICATION_RESULT_CLASSES: Record<VerificationErrorCode, "service_fault" | "verification_outcome" | null> = {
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

export function verificationError(code: unknown, requestId?: string) {
  const safeCode: VerificationErrorCode = typeof code === "string" && Object.hasOwn(VERIFICATION_ERRORS, code)
    ? code as VerificationErrorCode : "INTERNAL_ERROR";
  const response: VerificationErrorResponse = { version: 1 as const, code: safeCode, ...VERIFICATION_ERRORS[safeCode] };
  if (typeof requestId === "string" && requestId.length > 0) response.requestId = requestId;
  return response;
}

/** Only explicitly recognized machine codes are mapped; never interpret free-form messages. */
export function verificationErrorFromFailure(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code;
  const status = (error as { meta?: { status?: number } } | null)?.meta?.status;
  if (code === "EXTERNAL_HTTP_ERROR" && (status === 401 || status === 403)) return verificationError("CONFIGURATION_ERROR");
  if (code === "EXTERNAL_HTTP_ERROR" && (status === 400 || status === 422)) return verificationError("INVALID_INPUT");
  const aliases: Record<string, VerificationErrorCode> = {
    TIMEOUT: "PROVIDER_TIMEOUT", EXTERNAL_TIMEOUT: "PROVIDER_TIMEOUT",
    EXTERNAL_CONNECTION: "PROVIDER_UNAVAILABLE", EXTERNAL_HTTP_ERROR: "PROVIDER_UNAVAILABLE",
    EXTERNAL_INVALID_RESPONSE: "PROVIDER_INVALID_RESPONSE", EXTERNAL_ABORTED: "CANCELLED",
  };
  return verificationError(typeof code === "string" ? aliases[code] ?? code : undefined);
}

export function publicVerification<T extends { status: string; error?: string; errorCode?: string }>(record: T, requestId?: string) {
  const { error: _privateError, errorCode, ...safe } = record;
  const failure = record.status === "cancelled" ? verificationError("CANCELLED", requestId)
    : record.status === "failed" ? verificationError(errorCode, requestId) : undefined;
  return { ...safe, ...(failure ? { error: failure.message, failure } : {}) };
}
