/**
 * session-state.ts
 *
 * Clears or isolates user-specific cached state when an account session ends
 * (frontend/context/AuthSessionContext.tsx calls these helpers from its
 * single `adopt()` transition point).
 *
 * Shared-state boundaries covered here:
 *
 * - React Query cache — dashboards, creator listings and job views are cached
 *   per account; the whole query/mutation cache is dropped so nothing from the
 *   previous account can render for the next one.
 * - Verification service caches — public verification lookups and creator
 *   listings held in `services/verificationCache.ts` are flushed, and status
 *   polling loops for the previous account's jobs stop.
 * - Wizard draft state — the in-progress verification draft (file metadata,
 *   hashes, manifest) is reset via its store.
 * - Persisted drafts and cache:* web-storage entries — upload drafts keyed
 *   `stellar-veriphy:certificate-upload-draft:*` and `cache:` prefixed
 *   entries are removed; unrelated keys are preserved.
 * - Preferences — device-level preferences (theme, language) are not sensitive
 *   and are kept, but they are isolated per account: switching directly to a
 *   different account rebinds them to the new subject and resets their values,
 *   so toggles like email notifications never carry across accounts.
 *
 * Wallet connection state (`sv_wallet_type` / `sv_wallet_key`) is
 * deliberately device-scoped: it describes the browser's wallet, not the
 * signed-in account, and disconnecting a wallet is an explicit user action.
 */

import { queryClient } from "@/config/cache";
import { clearSessionScopedVerificationState } from "@/services/verificationCache";
import { useWizardStore } from "@/src/features/verification/store/wizard.store";
import { usePreferencesStore } from "@/store/usePreferencesStore";

/**
 * Test seam. Production bindings call the real shared-state owners; unit
 * tests swap the two cache clears for spies so the sweep's boundaries can be
 * asserted without depending on Jest module-mock plumbing across the
 * lazily-required graph.
 */
export interface SessionStateDeps {
  clearQueryCache: () => void;
  clearVerificationCaches: () => void;
  resetWizardDraft: () => void;
  rebindPreferences: (subject: string | null) => void;
}

const deps: SessionStateDeps = {
  clearQueryCache: () => queryClient.clear(),
  clearVerificationCaches: () => clearSessionScopedVerificationState(),
  resetWizardDraft: () => useWizardStore.getState().reset(),
  rebindPreferences: (subject) => usePreferencesStore.getState().rebindSubject(subject),
};

/** Replaces sweep dependencies (tests only). */
export function __setSessionStateDepsForTests(overrides: Partial<SessionStateDeps>): void {
  Object.assign(deps, overrides);
}

/** SessionStorage keys that hold account-scoped wizard drafts. */
const SESSION_SCOPED_SESSION_STORAGE_KEYS: readonly string[] = ["stellar-veriphy-wizard"];

/** localStorage key prefixes that hold account-scoped drafts or cache entries. */
const SESSION_SCOPED_LOCAL_STORAGE_PREFIXES: readonly string[] = [
  "stellar-veriphy:certificate-upload-draft:",
  "cache:",
];

/** True when a session moved directly from one account subject to another. */
export function didSessionSubjectChange(previous: string | null, next: string | null): boolean {
  return previous !== null && next !== null && previous !== next;
}

function removeSessionScopedStorage(): number {
  if (typeof window === "undefined") return 0;
  let removed = 0;

  try {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      const doomed: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key) continue;
        const isSessionScoped =
          SESSION_SCOPED_LOCAL_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix)) ||
          SESSION_SCOPED_SESSION_STORAGE_KEYS.includes(key);
        if (isSessionScoped) doomed.push(key);
      }
      for (const key of doomed) {
        storage.removeItem(key);
        removed += 1;
      }
    }
  } catch {
    // Storage may be unavailable (private mode, quota); clearing is best-effort.
  }
  return removed;
}

export interface SessionStateSweepSummary {
  queryCacheCleared: true;
  verificationCachesCleared: true;
  wizardReset: true;
  storageKeysRemoved: number;
}

/**
 * Clears every user-specific cached state bound to the ending session. Safe to
 * call repeatedly (idempotent) and from any transition that ends a session:
 * explicit sign-out, expiry, revocation, or a cross-tab storage event.
 */
export function clearUserScopedSessionState(): SessionStateSweepSummary {
  deps.clearQueryCache();
  deps.clearVerificationCaches();
  deps.resetWizardDraft();
  const storageKeysRemoved = removeSessionScopedStorage();
  return {
    queryCacheCleared: true,
    verificationCachesCleared: true,
    wizardReset: true,
    storageKeysRemoved,
  };
}

/**
 * Isolates account-scoped state when a session switches directly between two
 * account subjects (account switching): runs the full sweep and rebinds the
 * persisted preferences store to the new subject, resetting its values.
 */
export function isolateSessionStateForSubject(
  nextSubject: string | null,
  previousSubject: string | null
): boolean {
  if (!didSessionSubjectChange(previousSubject, nextSubject)) return false;
  clearUserScopedSessionState();
  deps.rebindPreferences(nextSubject);
  return true;
}
