/**
 * verificationCache.ts
 *
 * Session-scoped facade over the verification lookup caches.
 *
 * The React Query cache handles query-level state; this module owns the
 * service-level caches that survive outside React's tree:
 *
 * - `certificateVerificationService` keeps short-lived TTL caches of public
 *   verification lookups and creator listings (`invalidateCertificateCache`).
 * - `verificationStatusService` keeps active polling loops per job; polling
 *   belongs to the account that started it, so it must stop at session end.
 *
 * `CacheInvalidationContext` imports both cache primitives from here, and the
 * session-end sweep in `frontend/lib/session-state.ts` calls
 * `clearSessionScopedVerificationState` so no cached verification response or
 * running poll outlives the account session that produced it.
 */

import { invalidateCertificateCache } from "./certificateVerificationService";
import { verificationStatusService } from "./verificationStatusService";

export {
  /** Drop cached verification responses for one certificate, or all of them. */
  invalidateCertificateCache,
};

/**
 * Clears every cached public verification response (all certificates and
 * creator listings). Called by cache invalidation flows after mutations and
 * mutations that cannot be narrowed to a single certificate.
 */
export function clearVerificationStatusCache(): void {
  invalidateCertificateCache();
}

/**
 * Session-end sweep for verification state: flush all cached verification
 * lookups and stop any status polling loops still running for jobs owned by
 * the ending session.
 */
export function clearSessionScopedVerificationState(): void {
  invalidateCertificateCache();
  verificationStatusService.unwatchAll();
}
