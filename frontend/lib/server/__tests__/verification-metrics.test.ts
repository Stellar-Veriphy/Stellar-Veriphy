import { VERIFICATION_RESULT_CLASSES } from "../../../../backend/src/verification-errors";
import { VERIFICATION_ACTIONS } from "../../verificationErrors";
import { pipelineMetrics } from "../pipeline-observability";
import {
  recordVerificationFailure,
  recordVerificationSuccess,
  RESULT_CLASSES,
} from "../verification-metrics";

const value = (result: string, category: string): number => {
  const prefix = `sv_verification_results_total{result="${result}",category="${category}"} `;
  const line = pipelineMetrics()
    .split("\n")
    .find((l) => l.startsWith(prefix));
  return line ? Number(line.slice(prefix.length)) : NaN;
};

test("frontend and backend classify every error code the same way", () => {
  expect(RESULT_CLASSES).toEqual(VERIFICATION_RESULT_CLASSES);
  expect(Object.keys(RESULT_CLASSES).sort()).toEqual(Object.keys(VERIFICATION_ACTIONS).sort());
});

test("every series is exported at zero before anything happens", () => {
  expect(value("succeeded", "none")).toBe(0);
  expect(value("service_fault", "provider_timeout")).toBe(0);
  expect(value("verification_outcome", "verification_rejected")).toBe(0);
});

test("service faults and verification outcomes are counted separately", () => {
  recordVerificationSuccess();
  recordVerificationFailure("PROVIDER_TIMEOUT");
  recordVerificationFailure("INVALID_INPUT");

  expect(value("succeeded", "none")).toBe(1);
  expect(value("service_fault", "provider_timeout")).toBe(1);
  expect(value("verification_outcome", "invalid_input")).toBe(1);
});

test("cancellation is not counted and unknown text never becomes a label", () => {
  const before = pipelineMetrics();
  recordVerificationFailure("CANCELLED");
  expect(pipelineMetrics()).toBe(before);

  recordVerificationFailure("alice@example.com/passport.png");
  expect(pipelineMetrics()).not.toContain("alice");
  expect(value("service_fault", "internal_error")).toBe(1);
});
