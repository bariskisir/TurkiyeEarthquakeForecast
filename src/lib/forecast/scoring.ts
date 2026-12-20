/**
 * @fileoverview Candidate scoring and selection: bounded composite hazard score,
 * min-max display normalisation to [40, 99], signal-level bands, and greedy
 * spatial de-duplication of ranked cells.
 */
import type { MagnitudeThreshold } from "@/lib/types";
import {
  MIN_CANDIDATE_SEPARATION_CELLS,
  SCORE_MAXIMUM,
  SCORE_MINIMUM,
  type ScoringWeights,
} from "./config";
import { clamp } from "./numeric";
import type { ThresholdCellField } from "./types";

/** Raw composite score for one threshold-scaled cell; all modifiers are bounded. */
export function computeRawCompositeScore(
  cell: ThresholdCellField,
  weights: ScoringWeights,
  threshold: MagnitudeThreshold,
): number {
  let rawScore = Math.log10(Math.max(1e-12, cell.annualRateAtThreshold));

  // Magnitude feasibility: soft penalty when observed neighbourhood max is below threshold.
  const magnitudeGap = Math.max(0, threshold - cell.maximumMagnitude);
  const sigmaFeasibility = 0.8;
  const feasibility = Math.exp(
    -(magnitudeGap * magnitudeGap) / (2 * sigmaFeasibility * sigmaFeasibility),
  );
  rawScore += Math.log(Math.max(feasibility, 1e-6));

  if (cell.bValueAnomaly !== null && cell.globalBValue > 0) {
    rawScore +=
      weights.bValueAnomaly * clamp(cell.bValueAnomaly / cell.globalBValue, 0, 0.5);
  }

  if (cell.naturalTimeProgress !== null) {
    const shift = cell.naturalTimeProgress - 0.5;
    rawScore += weights.naturalTime * clamp(shift, -0.5, 0.5);
  }

  if (Number.isFinite(cell.energyRatePerYear)) {
    rawScore += weights.energyRate * Math.tanh(cell.energyRatePerYear / 1e9);
  }

  if (cell.coefficientOfVariation !== null) {
    const cvDeviation = (cell.coefficientOfVariation - 1) / 2;
    rawScore += weights.coefficientOfVariation * clamp(cvDeviation, 0, 1);
  }

  if (threshold === 6 || threshold === 7) {
    rawScore += weights.largeEventRecurrence * cell.largeEventRecurrence[threshold].score;
  }

  return rawScore;
}

/** Min-max normalises raw scores of the selected reference pool to [40, 99]. */
export function normaliseDisplayScores(
  cells: readonly ThresholdCellField[],
): ThresholdCellField[] {
  let minimumScore = Infinity;
  let maximumScore = -Infinity;
  for (const cell of cells) {
    if (!Number.isFinite(cell.rawCompositeScore)) continue;
    if (cell.rawCompositeScore < minimumScore) minimumScore = cell.rawCompositeScore;
    if (cell.rawCompositeScore > maximumScore) maximumScore = cell.rawCompositeScore;
  }
  const hasRange =
    Number.isFinite(minimumScore) &&
    Number.isFinite(maximumScore) &&
    maximumScore > minimumScore;

  return cells.map((cell) => {
    if (!Number.isFinite(cell.rawCompositeScore) || !hasRange) {
      return { ...cell, displayScore: SCORE_MINIMUM };
    }
    const relativePosition =
      (cell.rawCompositeScore - minimumScore) / (maximumScore - minimumScore);
    const displayScore =
      Math.round(
        clamp(
          SCORE_MINIMUM + (SCORE_MAXIMUM - SCORE_MINIMUM + 1) * relativePosition,
          SCORE_MINIMUM,
          SCORE_MAXIMUM,
        ) * 10,
      ) / 10;
    return { ...cell, displayScore };
  });
}

export type SignalLevel = "elevated" | "notable" | "high" | "very high";

/** Maps a display score to its qualitative band. */
export function scoreToSignalLevel(score: number): SignalLevel {
  if (score >= 92) return "very high";
  if (score >= 80) return "high";
  if (score >= 65) return "notable";
  return "elevated";
}

/**
 * Greedy spatial de-duplication: sorts candidates by primary score with deterministic
 * row/column tie-breakers, skips non-finite scores, and accepts cells at least
 * `minSeparationCells` away from all previously selected cells.
 */
export function selectCandidatesSpatially(
  candidates: readonly ThresholdCellField[],
  maxCount: number,
  primaryScoreFn: (cell: ThresholdCellField) => number = (cell) => cell.rawCompositeScore,
  minSeparationCells: number = MIN_CANDIDATE_SEPARATION_CELLS,
): ThresholdCellField[] {
  const sorted = [...candidates].sort((left, right) => {
    const scoreDifference = primaryScoreFn(right) - primaryScoreFn(left);
    return Number.isNaN(scoreDifference) || scoreDifference === 0
      ? left.gridRow - right.gridRow || left.gridCol - right.gridCol
      : scoreDifference;
  });
  const selected: ThresholdCellField[] = [];
  for (const candidate of sorted) {
    if (!Number.isFinite(primaryScoreFn(candidate))) continue;
    const tooClose = selected.some(
      (existing) =>
        Math.hypot(
          existing.gridRow - candidate.gridRow,
          existing.gridCol - candidate.gridCol,
        ) < minSeparationCells,
    );
    if (tooClose) continue;
    selected.push(candidate);
    if (selected.length >= maxCount) break;
  }
  return selected;
}
