/**
 * packages/shared/governance/thresholdSimulation.ts
 *
 * Batch simulation over governed trust thresholds.
 *
 * A governance proposal usually changes several trust thresholds at once.
 * Reviewers need the combined answer before the proposal is drafted: which
 * individual changes are possible, and what the minimum review impact of the
 * batch is. This module evaluates each change with the rules in
 * `trust-thresholds.ts` and aggregates them into one summary; it never
 * mutates the governed defaults.
 *
 * @module shared/governance/thresholdSimulation
 */

import {
  DEFAULT_TRUST_THRESHOLDS,
  evaluateThresholdChange,
  highestThresholdImpact,
  type ThresholdChangeDecision,
  type TrustThresholdChange,
} from "./trust-thresholds";

export interface ThresholdSimulationInput {
  /** Proposed threshold changes to evaluate together. */
  changes: TrustThresholdChange[];
}

export interface ThresholdSimulationResult {
  /** One decision per proposed change, in input order. */
  decisions: ThresholdChangeDecision[];
  /**
   * Highest minimum impact across the batch, or undefined when there are no
   * changes — the impact a governance proposal for this batch must carry.
   */
  batchImpact: ReturnType<typeof highestThresholdImpact>;
  /** True when every change is individually allowed without elevated review. */
  allChangesAllowed: boolean;
  /** True when at least one change violates a hard bound and can never apply. */
  containsRejectedChange: boolean;
}

/** Simulates a batch of trust-threshold changes without applying them. */
export function simulateThresholdChanges(
  input: ThresholdSimulationInput
): ThresholdSimulationResult {
  const decisions = input.changes.map((change) => evaluateThresholdChange(change));
  return {
    decisions,
    batchImpact: highestThresholdImpact(input.changes),
    allChangesAllowed: decisions.length > 0 && decisions.every((d) => d.outcome === "allowed"),
    containsRejectedChange: decisions.some(
      (d) => d.outcome === "below_floor" || d.outcome === "above_ceiling"
    ),
  };
}

/** Snapshot of every governed threshold, for review UIs and export tooling. */
export function listSimulatableThresholds() {
  return Object.values(DEFAULT_TRUST_THRESHOLDS).map((threshold) => ({
    key: threshold.key,
    displayName: threshold.displayName,
    value: threshold.value,
    floor: threshold.floor,
    ceiling: threshold.ceiling,
  }));
}
