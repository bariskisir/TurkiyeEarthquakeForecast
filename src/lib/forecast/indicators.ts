/**
 * @fileoverview Per-cell seismicity indicators and statistics: energy release,
 * inter-event coefficient of variation, natural-time progress, rate-change z-value,
 * magnitude deficit, and 3x3-neighbourhood aggregation.
 */
import { SECONDS_PER_DAY, SECONDS_PER_YEAR } from "@/lib/time";
import {
  CENTROID_DECAY_SECONDS,
  ENERGY_CONSTANT,
  ENERGY_EXPONENT_M,
  LATITUDE_CELL_COUNT,
  LONGITUDE_CELL_COUNT,
  MINIMUM_GAPS_FOR_CV,
  NOWCAST_M_SMALL,
  NOWCAST_M_TARGET,
  RATE_CHANGE_RECENT_WINDOW_DAYS,
  SQRT_ENERGY_CONSTANT,
  SQRT_ENERGY_EXPONENT_M,
  TOTAL_CELL_COUNT,
} from "./config";
import { cellInGrid, cellIndex, latitudeToRow, longitudeToColumn } from "./geometry";
import { clamp } from "./numeric";
import type { CellAccumulator, PreparedEvent } from "./types";

/** Radiated seismic energy in Joules: E = 10^(1.5 M + 4.8). */
export function magnitudeToEnergyJoules(magnitude: number): number {
  return 10 ** (ENERGY_EXPONENT_M * magnitude + ENERGY_CONSTANT);
}

/** Square-root energy: sqrt(E) = 10^(0.75 M + 2.4). */
export function magnitudeToSqrtEnergy(magnitude: number): number {
  return 10 ** (SQRT_ENERGY_EXPONENT_M * magnitude + SQRT_ENERGY_CONSTANT);
}

/** Root-energy release rate over a time span in years. */
export function sqrtEnergyRate(totalSqrtEnergy: number, timeSpanYears: number): number {
  return timeSpanYears <= 0 ? 0 : totalSqrtEnergy / timeSpanYears;
}

/** Coefficient of variation of inter-event times; null when fewer than 3 gaps exist. */
export function computeCoefficientOfVariation(
  interEventGapSum: number,
  interEventGapSumOfSquares: number,
  gapCount: number,
): number | null {
  if (gapCount < MINIMUM_GAPS_FOR_CV) return null;
  const meanGap = interEventGapSum / gapCount;
  if (meanGap <= 0) return null;
  const variance =
    (interEventGapSumOfSquares - (interEventGapSum * interEventGapSum) / gapCount) /
    (gapCount - 1);
  if (variance < 0) return null;
  return Math.sqrt(variance) / meanGap;
}

/** Habermann beta z-value comparing recent-window rate with long-term rate. */
export function computeRateChangeZValue(
  recentEventCount: number,
  fullEventCount: number,
  recentWindowDays: number,
  fullSpanDays: number,
): number | null {
  if (fullSpanDays <= 0 || recentWindowDays <= 0 || fullEventCount <= 0) return null;
  const longTermRate = fullEventCount / fullSpanDays;
  const recentRate = recentEventCount / recentWindowDays;
  const denominator = Math.sqrt(longTermRate / recentWindowDays);
  if (denominator <= 0) return 0;
  return (recentRate - longTermRate) / denominator;
}

/** Expected minus observed maximum magnitude, clamped to [-1, 5]. */
export function computeMagnitudeDeficit(
  expectedMaximumMagnitude: number,
  observedMaximumMagnitude: number,
  completenessMagnitude: number,
): number | null {
  if (!Number.isFinite(expectedMaximumMagnitude)) return null;
  if (observedMaximumMagnitude < completenessMagnitude) return null;
  return clamp(expectedMaximumMagnitude - observedMaximumMagnitude, -1, 5);
}

/** Mean observation quality over a neighbourhood. */
export function computeMeanQuality(qualitySum: number, qualityCount: number): number {
  return qualityCount <= 0 ? 0 : qualitySum / qualityCount;
}

/** Gutenberg-Richter expected small-event count between target events: 10^(b*(M_T - M_S)). */
export function computeGRNormalisation(
  bValue: number,
  targetThreshold: number = NOWCAST_M_TARGET,
  smallThreshold: number = NOWCAST_M_SMALL,
): number {
  return 10 ** (bValue * (targetThreshold - smallThreshold));
}

/** Bounded natural-time cycle progress 1 - exp(-n / N_GR); null before any target event. */
export function computeNaturalTimeProgress(
  smallEventCountSinceTarget: number,
  grNormalisation: number,
  hasHadTargetEvent: boolean,
): number | null {
  if (!hasHadTargetEvent) return null;
  return 1 - Math.exp(-smallEventCountSinceTarget / Math.max(1, grNormalisation));
}

export interface NeighbourhoodStatistics {
  qualityWeightedCount: Float64Array;
  simpleCount: Float64Array;
  qualitySum: Float64Array;
  qualityCount: Float64Array;
  lastTimestamp: Float64Array;
  lastMagnitude: Float64Array;
  latitudeWeighted: Float64Array;
  longitudeWeighted: Float64Array;
  centroidWeight: Float64Array;
  magnitudeSum: Float64Array;
  magnitudeCount: Float64Array;
  recentEventCount: Float64Array;
  fullEventCount: Float64Array;
  sqrtEnergySum: Float64Array;
  interEventGapSum: Float64Array;
  interEventGapSumOfSquares: Float64Array;
  interEventGapCount: Float64Array;
  previousEventTimestamp: Float64Array;
  naturalTimeSmallCount: Float64Array;
  hadTargetEvent: Uint8Array;
}

function emptyAccumulator(): CellAccumulator {
  return {
    latitudeWeighted: 0,
    longitudeWeighted: 0,
    centroidWeight: 0,
    magnitudeSum: 0,
    magnitudeCount: 0,
    qualityWeightedCount: 0,
    simpleCount: 0,
    lastEventTimestamp: 0,
    lastEventMagnitude: 0,
    sqrtEnergySum: 0,
    recentWindowEventCount: 0,
    fullWindowEventCount: 0,
  };
}

/** Accumulates per-cell statistics in one pass over complete events above Mc. */
export function accumulateCells(
  events: readonly PreparedEvent[],
  completenessMagnitude: number,
  currentTimestamp: number,
  indicatorStartTimestamp: number,
): CellAccumulator[] {
  const accumulators = Array.from({ length: TOTAL_CELL_COUNT }, emptyAccumulator);
  const recentWindowStartTimestamp =
    currentTimestamp - RATE_CHANGE_RECENT_WINDOW_DAYS * SECONDS_PER_DAY;

  for (const event of events) {
    const row = latitudeToRow(event.latitude);
    const column = longitudeToColumn(event.longitude);
    if (!cellInGrid(row, column)) continue;
    const accumulator = accumulators[cellIndex(row, column)];
    const ageYears = (currentTimestamp - event.timestamp) / SECONDS_PER_YEAR;
    const centroidWeight =
      event.quality *
      10 ** (0.3 * (event.magnitude - completenessMagnitude)) *
      Math.exp(-ageYears / (CENTROID_DECAY_SECONDS / SECONDS_PER_YEAR));
    accumulator.latitudeWeighted += event.latitude * centroidWeight;
    accumulator.longitudeWeighted += event.longitude * centroidWeight;
    accumulator.centroidWeight += centroidWeight;
    accumulator.magnitudeSum += event.magnitude;
    accumulator.magnitudeCount++;
    accumulator.qualityWeightedCount += event.quality;
    accumulator.simpleCount++;
    if (event.timestamp > accumulator.lastEventTimestamp) {
      accumulator.lastEventTimestamp = event.timestamp;
      accumulator.lastEventMagnitude = event.magnitude;
    }
    if (event.timestamp >= indicatorStartTimestamp) {
      accumulator.sqrtEnergySum += magnitudeToSqrtEnergy(event.magnitude);
      accumulator.fullWindowEventCount++;
      if (event.timestamp >= recentWindowStartTimestamp) {
        accumulator.recentWindowEventCount++;
      }
    }
  }
  return accumulators;
}

function emptyNeighbourhood(): NeighbourhoodStatistics {
  return {
    qualityWeightedCount: new Float64Array(TOTAL_CELL_COUNT),
    simpleCount: new Float64Array(TOTAL_CELL_COUNT),
    qualitySum: new Float64Array(TOTAL_CELL_COUNT),
    qualityCount: new Float64Array(TOTAL_CELL_COUNT),
    lastTimestamp: new Float64Array(TOTAL_CELL_COUNT),
    lastMagnitude: new Float64Array(TOTAL_CELL_COUNT),
    latitudeWeighted: new Float64Array(TOTAL_CELL_COUNT),
    longitudeWeighted: new Float64Array(TOTAL_CELL_COUNT),
    centroidWeight: new Float64Array(TOTAL_CELL_COUNT),
    magnitudeSum: new Float64Array(TOTAL_CELL_COUNT),
    magnitudeCount: new Float64Array(TOTAL_CELL_COUNT),
    recentEventCount: new Float64Array(TOTAL_CELL_COUNT),
    fullEventCount: new Float64Array(TOTAL_CELL_COUNT),
    sqrtEnergySum: new Float64Array(TOTAL_CELL_COUNT),
    interEventGapSum: new Float64Array(TOTAL_CELL_COUNT),
    interEventGapSumOfSquares: new Float64Array(TOTAL_CELL_COUNT),
    interEventGapCount: new Float64Array(TOTAL_CELL_COUNT),
    previousEventTimestamp: new Float64Array(TOTAL_CELL_COUNT),
    naturalTimeSmallCount: new Float64Array(TOTAL_CELL_COUNT),
    hadTargetEvent: new Uint8Array(TOTAL_CELL_COUNT),
  };
}

/**
 * Pools cell accumulators over 3x3 neighbourhoods and scans indicator events in time
 * order to derive inter-event gaps and natural-time counters per neighbourhood.
 */
export function buildNeighbourhoodStatistics(
  accumulators: readonly CellAccumulator[],
  indicatorEvents: readonly PreparedEvent[],
): NeighbourhoodStatistics {
  const neighbourhood = emptyNeighbourhood();
  for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
    for (let column = 0; column < LONGITUDE_CELL_COUNT; column++) {
      const targetIndex = cellIndex(row, column);
      for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
        for (let columnOffset = -1; columnOffset <= 1; columnOffset++) {
          const neighbourRow = row + rowOffset;
          const neighbourColumn = column + columnOffset;
          if (!cellInGrid(neighbourRow, neighbourColumn)) continue;
          const accumulator = accumulators[cellIndex(neighbourRow, neighbourColumn)];
          neighbourhood.qualityWeightedCount[targetIndex] += accumulator.qualityWeightedCount;
          neighbourhood.simpleCount[targetIndex] += accumulator.simpleCount;
          neighbourhood.qualitySum[targetIndex] += accumulator.qualityWeightedCount;
          neighbourhood.qualityCount[targetIndex] += accumulator.simpleCount;
          neighbourhood.latitudeWeighted[targetIndex] += accumulator.latitudeWeighted;
          neighbourhood.longitudeWeighted[targetIndex] += accumulator.longitudeWeighted;
          neighbourhood.centroidWeight[targetIndex] += accumulator.centroidWeight;
          neighbourhood.magnitudeSum[targetIndex] += accumulator.magnitudeSum;
          neighbourhood.magnitudeCount[targetIndex] += accumulator.magnitudeCount;
          neighbourhood.sqrtEnergySum[targetIndex] += accumulator.sqrtEnergySum;
          neighbourhood.recentEventCount[targetIndex] += accumulator.recentWindowEventCount;
          neighbourhood.fullEventCount[targetIndex] += accumulator.fullWindowEventCount;
          if (accumulator.lastEventTimestamp > neighbourhood.lastTimestamp[targetIndex]) {
            neighbourhood.lastTimestamp[targetIndex] = accumulator.lastEventTimestamp;
            neighbourhood.lastMagnitude[targetIndex] = accumulator.lastEventMagnitude;
          }
        }
      }
    }
  }

  for (const event of indicatorEvents) {
    const eventRow = latitudeToRow(event.latitude);
    const eventColumn = longitudeToColumn(event.longitude);
    for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
      for (let columnOffset = -1; columnOffset <= 1; columnOffset++) {
        const row = eventRow + rowOffset;
        const column = eventColumn + columnOffset;
        if (!cellInGrid(row, column)) continue;
        const index = cellIndex(row, column);
        const previousTimestamp = neighbourhood.previousEventTimestamp[index];
        if (previousTimestamp > 0 && event.timestamp > previousTimestamp) {
          const gapDays = (event.timestamp - previousTimestamp) / SECONDS_PER_DAY;
          neighbourhood.interEventGapSum[index] += gapDays;
          neighbourhood.interEventGapSumOfSquares[index] += gapDays * gapDays;
          neighbourhood.interEventGapCount[index]++;
        }
        neighbourhood.previousEventTimestamp[index] = event.timestamp;
        if (event.magnitude >= NOWCAST_M_TARGET) {
          neighbourhood.naturalTimeSmallCount[index] = 0;
          neighbourhood.hadTargetEvent[index] = 1;
        } else if (event.magnitude >= NOWCAST_M_SMALL && neighbourhood.hadTargetEvent[index]) {
          neighbourhood.naturalTimeSmallCount[index]++;
        }
      }
    }
  }
  return neighbourhood;
}

/** Maximum observed magnitude over each cell's 3x3 neighbourhood using all prepared events. */
export function buildHistoricalMaximumMagnitude(
  events: readonly PreparedEvent[],
): Float64Array {
  const maximumMagnitudes = new Float64Array(TOTAL_CELL_COUNT);
  for (const event of events) {
    const eventRow = latitudeToRow(event.latitude);
    const eventColumn = longitudeToColumn(event.longitude);
    for (let rowOffset = -1; rowOffset <= 1; rowOffset++) {
      for (let columnOffset = -1; columnOffset <= 1; columnOffset++) {
        const row = eventRow + rowOffset;
        const column = eventColumn + columnOffset;
        if (!cellInGrid(row, column)) continue;
        const index = cellIndex(row, column);
        if (event.magnitude > maximumMagnitudes[index]) {
          maximumMagnitudes[index] = event.magnitude;
        }
      }
    }
  }
  return maximumMagnitudes;
}
