/**
 * Unit tests for the session-end state sweep (`lib/session-state.ts`).
 *
 * Covers the shared state boundaries that must not survive a session end or
 * an account switch: the React Query cache, verification service caches and
 * polling, the wizard draft store, persisted upload-draft/cache storage keys,
 * and per-account isolation of the preferences store.
 */

type MemoryStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
  key: (index: number) => string | null;
  clear: () => void;
  length: number;
};

function memoryStorage(): MemoryStorage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => void store.set(key, value),
    removeItem: (key) => void store.delete(key),
    key: (index) => Array.from(store.keys())[index] ?? null,
    clear: () => store.clear(),
    get length() {
      return store.size;
    },
  };
}

type SessionStateModule = typeof import("@/lib/session-state");
type WizardStore = typeof import("@/src/features/verification/store/wizard.store");
type PreferencesStore = typeof import("@/store/usePreferencesStore");

// Loaded lazily in beforeAll so the storage globals exist before zustand
// persist middleware and the sweep's window guards evaluate them.
let sessionState: SessionStateModule;
let useWizardStore: WizardStore["useWizardStore"];
let usePreferencesStore: PreferencesStore["usePreferencesStore"];
let localStorageStub: MemoryStorage;
let sessionStorageStub: MemoryStorage;
let clearQueryCacheMock: jest.Mock;
let clearVerificationCachesMock: jest.Mock;

beforeAll(() => {
  localStorageStub = memoryStorage();
  sessionStorageStub = memoryStorage();
  (globalThis as { window?: unknown }).window = {
    localStorage: localStorageStub,
    sessionStorage: sessionStorageStub,
  };
  (globalThis as { localStorage?: unknown }).localStorage = localStorageStub;
  (globalThis as { sessionStorage?: unknown }).sessionStorage = sessionStorageStub;

  jest.isolateModules(() => {
    sessionState = require("@/lib/session-state") as SessionStateModule;
    useWizardStore = require("@/src/features/verification/store/wizard.store").useWizardStore;
    usePreferencesStore = require("@/store/usePreferencesStore").usePreferencesStore;
  });

  clearQueryCacheMock = jest.fn();
  clearVerificationCachesMock = jest.fn();
  sessionState.__setSessionStateDepsForTests({
    clearQueryCache: clearQueryCacheMock,
    clearVerificationCaches: clearVerificationCachesMock,
  });
});

beforeEach(() => {
  localStorageStub.clear();
  sessionStorageStub.clear();
  clearQueryCacheMock.mockClear();
  clearVerificationCachesMock.mockClear();
});

describe("didSessionSubjectChange", () => {
  it("detects direct account switches only", () => {
    expect(sessionState.didSessionSubjectChange("user-a", "user-b")).toBe(true);
    expect(sessionState.didSessionSubjectChange("user-a", "user-a")).toBe(false);
    expect(sessionState.didSessionSubjectChange(null, "user-b")).toBe(false);
    expect(sessionState.didSessionSubjectChange("user-a", null)).toBe(false);
    expect(sessionState.didSessionSubjectChange(null, null)).toBe(false);
  });
});

describe("clearUserScopedSessionState", () => {
  it("drops the query cache, verification caches and the wizard draft", () => {
    useWizardStore.getState().setStep(3);
    useWizardStore.getState().setContentHash("sha256:sensitive-draft");
    useWizardStore.getState().setManifestHash("sha256:sensitive-manifest");

    const summary = sessionState.clearUserScopedSessionState();

    expect(clearQueryCacheMock).toHaveBeenCalledTimes(1);
    expect(clearVerificationCachesMock).toHaveBeenCalledTimes(1);
    expect(summary).toMatchObject({
      queryCacheCleared: true,
      verificationCachesCleared: true,
      wizardReset: true,
    });
    const wizard = useWizardStore.getState();
    expect(wizard.currentStep).toBe(0);
    expect(wizard.contentHash).toBe("");
    expect(wizard.manifestHash).toBe("");
  });

  it("removes session-scoped storage keys and preserves unrelated ones", () => {
    localStorageStub.setItem("cache:certificates:detail:1", "{}");
    localStorageStub.setItem("stellar-veriphy:certificate-upload-draft:v1", "{}");
    localStorageStub.setItem("keep-me", "device-level");
    sessionStorageStub.setItem("stellar-veriphy-wizard", "{}");

    const summary = sessionState.clearUserScopedSessionState();

    expect(summary.storageKeysRemoved).toBe(3);
    expect(localStorageStub.getItem("cache:certificates:detail:1")).toBeNull();
    expect(localStorageStub.getItem("stellar-veriphy:certificate-upload-draft:v1")).toBeNull();
    expect(sessionStorageStub.getItem("stellar-veriphy-wizard")).toBeNull();
    expect(localStorageStub.getItem("keep-me")).toBe("device-level");
  });
});

describe("isolateSessionStateForSubject", () => {
  it("sweeps and rebinds preferences when the account subject changes", () => {
    usePreferencesStore.getState().rebindSubject("user-a");
    usePreferencesStore.getState().setPreference("emailNotifications", false);
    usePreferencesStore.getState().setPreference("language", "fr");

    expect(sessionState.isolateSessionStateForSubject("user-b", "user-a")).toBe(true);

    expect(clearQueryCacheMock).toHaveBeenCalledTimes(1);
    expect(clearVerificationCachesMock).toHaveBeenCalledTimes(1);
    const preferences = usePreferencesStore.getState();
    expect(preferences.boundSubject).toBe("user-b");
    expect(preferences.emailNotifications).toBe(true);
    expect(preferences.language).toBe("en");
  });

  it("does not sweep for first sign-in, repeated sign-in or sign-out", () => {
    expect(sessionState.isolateSessionStateForSubject("user-c", null)).toBe(false);
    expect(sessionState.isolateSessionStateForSubject("user-c", "user-c")).toBe(false);
    expect(sessionState.isolateSessionStateForSubject(null, "user-c")).toBe(false);
    expect(clearQueryCacheMock).not.toHaveBeenCalled();
    expect(clearVerificationCachesMock).not.toHaveBeenCalled();
  });
});

describe("preferences store isolation", () => {
  it("keeps values on first bind and on sign-out, resets on account switch", () => {
    // From a clean binding, first bind keeps current values.
    usePreferencesStore.getState().rebindSubject("user-a");
    usePreferencesStore.getState().setPreference("defaultView", "gallery");

    // Signing out preserves device-level preferences.
    usePreferencesStore.getState().rebindSubject(null);
    expect(usePreferencesStore.getState().defaultView).toBe("gallery");

    // Returning to the same account keeps values too.
    usePreferencesStore.getState().rebindSubject("user-a");
    usePreferencesStore.getState().setPreference("defaultView", "timeline");

    // Switching to another account resets account-scoped values.
    usePreferencesStore.getState().rebindSubject("user-z");
    const switched = usePreferencesStore.getState();
    expect(switched.boundSubject).toBe("user-z");
    expect(switched.defaultView).toBe("list");
    expect(switched.theme).toBe("system");
  });
});
