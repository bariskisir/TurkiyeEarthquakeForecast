/**
 * @fileoverview Offline forecast evaluation metrics (CSEP-style Poisson log-likelihood,
 * information gain per event, Brier score, and Brier skill score). Not used by the
 * production forecast route.
 */

/** Poisson log-likelihood for expected cell counts (constant log(y!) term omitted). */
export function poissonLogLikelihood(
  observedCounts: Float64Array,
  expectedCounts: Float64Array,
  cellCount: number,
): number {
  let logLikelihood = 0;
  for (let index = 0; index < cellCount; index++) {
    const observed = observedCounts[index];
    const expected = expectedCounts[index];
    if (expected <= 0) {
      if (observed > 0) return -Infinity;
      continue;
    }
    logLikelihood += observed * Math.log(expected) - expected;
  }
  return logLikelihood;
}

/** Mean log-likelihood difference per observed event between target and reference models. */
export function informationGainPerEvent(
  targetLL: number,
  referenceLL: number,
  totalObservedEvents: number,
): number {
  if (totalObservedEvents <= 0) return 0;
  return (targetLL - referenceLL) / totalObservedEvents;
}

/** Brier score: mean squared error between probabilities and binary outcomes. */
export function brierScore(
  forecastProbabilities: Float64Array,
  binaryOutcomes: Float64Array,
  count: number,
): number {
  if (count <= 0) return 0;
  let sumOfSquares = 0;
  for (let index = 0; index < count; index++) {
    const difference = forecastProbabilities[index] - binaryOutcomes[index];
    sumOfSquares += difference * difference;
  }
  return sumOfSquares / count;
}

/** Brier skill score relative to a reference Brier score. */
export function brierSkillScore(modelBrierScore: number, referenceBrierScore: number): number {
  if (referenceBrierScore <= 0) return 0;
  return 1 - modelBrierScore / referenceBrierScore;
}
