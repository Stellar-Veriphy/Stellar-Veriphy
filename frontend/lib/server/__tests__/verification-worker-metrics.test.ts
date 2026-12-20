import { enqueueJob } from "../jobs";
import { verificationResultMetrics } from "../verification-metrics";

jest.mock("../json-collection", () => {
  const records = new Map<string, unknown>();
  return {
    collection: () => ({
      get: async (id: string) => records.get(id),
      all: async () => [...records.values()],
      put: async (record: { id: string }) => {
        records.set(record.id, record);
      },
    }),
  };
});
jest.mock("../uploads", () => ({
  getUpload: async (id: string) =>
    id === "known" ? { id, createdAt: "2026-01-01", manifestHash: "hash", manifest: {} } : null,
}));
jest.mock("@stellarveriphy/shared", () => ({
  hashManifest: async () => "hash",
  validateUploadMetadata: (value: unknown) => ({ ok: true, value }),
}));

const line = (result: string, category: string, count: number) =>
  `sv_verification_results_total{result="${result}",category="${category}"} ${count}`;

test("the worker records each finished job under its result category", async () => {
  jest.spyOn(console, "info").mockImplementation(() => {});
  jest.spyOn(console, "warn").mockImplementation(() => {});

  await enqueueJob("known");
  await enqueueJob("missing"); // fails with INVALID_INPUT
  for (let i = 0; i < 100; i++) {
    if (verificationResultMetrics().includes(line("verification_outcome", "invalid_input", 1)))
      break;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  expect(verificationResultMetrics()).toContain(line("succeeded", "none", 1));
  expect(verificationResultMetrics()).toContain(line("verification_outcome", "invalid_input", 1));
});
