/**
 * @fileoverview Catalogue preparation and statistical estimation for the forecast engine:
 * observation-quality weighting, completeness magnitude (MAXC/GFT95/Delta-a), and
 * Gutenberg-Richter b-values at global and local neighbourhood scales.
 */
import type { CatalogEarthquake } from "@/lib/types";
import { parseCatalogUtc } from "@/lib/time";
import { clamp } from "./numeric";
import { pointInRegion } from "./geometry";
import {
  BVALUE_MAXIMUM,
  BVALUE_MINIMUM,
  COMPLETENESS_GOODNESS_OF_FIT,
  COMPLETENESS_MC_MAX,
  COMPLETENESS_MC_MIN,
  LATITUDE_CELL_COUNT,
  LOG10_OF_E,
  LONGITUDE_CELL_COUNT,
  MAGNITUDE_BIN_COUNT,
  MAGNITUDE_BIN_WIDTH,
  MINIMUM_EVENTS_FOR_BVALUE,
  TOTAL_CELL_COUNT,
} from "./config";
import type { PreparedEvent } from "./types";

/**
 * Assigns an observation-quality weight in [0.1, 1.0] based on review label,
 * contributing source count, inter-source magnitude spread, depth plausibility,
 * and primary-record status.
 */
export function computeObservationQuality(event: CatalogEarthquake): number {
  const label = event.quality?.toLocaleLowerCase("tr-TR") ?? "";

  let baseWeight: number;
  if (label === "reviewed" || label === "focal_mechanism") {
    baseWeight = 1.0;
  } else if (label === "turhec_extended") {
    baseWeight = 0.9;
  } else if (label === "i̇lksel" || label === "ilksel") {
    baseWeight = 0.74;
  } else if (label === "automatic") {
    baseWeight = 0.62;
  } else if (label === "historical_catalogue") {
    baseWeight = 0.48;
  } else {
    baseWeight = 0.82;
  }

  const sourceFactor = clamp(0.94 + 0.03 * Math.min(event.sourceCount, 3), 0.94, 1.03);
  baseWeight *= sourceFactor;

  if (event.magnitudeSpread !== null) {
    const spreadPenalty = clamp(1.04 - event.magnitudeSpread * 0.22, 0.68, 1.04);
    baseWeight *= spreadPenalty;
  }

  if (typeof event.depthKm === "number" && (event.depthKm < 0 || event.depthKm > 700)) {
    baseWeight *= 0.5;
  }

  if (!event.isPrimary) baseWeight *= 0.5;

  return clamp(baseWeight, 0.1, 1.0);
}

/**
 * Parses, filters, and weights catalogue events for the model.
 * Events with invalid/future timestamps, non-finite fields, or coordinates outside
 * the study rectangle are discarded. The returned array is not sorted.
 */
export function prepareEvents(
  catalogueEvents: readonly CatalogEarthquake[],
  currentTimestamp: number,
): PreparedEvent[] {
  const prepared: PreparedEvent[] = [];
  for (const event of catalogueEvents) {
    const timestamp = parseCatalogUtc(event.occurredAt);
    const { latitude, longitude, magnitude } = event;
    if (
      !Number.isFinite(timestamp) ||
      timestamp > currentTimestamp ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      !Number.isFinite(magnitude) ||
      !pointInRegion(latitude, longitude)
    ) {
      continue;
    }
    prepared.push({
      timestamp,
      latitude,
      longitude,
      magnitude,
      quality: computeObservationQuality(event),
      isBackground: true,
    });
  }
  return prepared;
}

/** Maximum-curvature estimate of completeness magnitude with conservative +0.2 correction. */
export function estimateMcByMaximumCurvature(
  magnitudes: Float64Array,
  magnitudeCount: number,
): number {
  const binCounts = new Float64Array(MAGNITUDE_BIN_COUNT);
  for (let index = 0; index < magnitudeCount; index++) {
    const binIndex = Math.floor(magnitudes[index] / MAGNITUDE_BIN_WIDTH);
    if (binIndex >= 0 && binIndex < MAGNITUDE_BIN_COUNT) binCounts[binIndex]++;
  }
  let modeBinIndex = 0;
  let modeBinValue = -1;
  for (let binIndex = 0; binIndex < MAGNITUDE_BIN_COUNT; binIndex++) {
    if (binCounts[binIndex] > modeBinValue) {
      modeBinValue = binCounts[binIndex];
      modeBinIndex = binIndex;
    }
  }
  return clamp(
    modeBinIndex * MAGNITUDE_BIN_WIDTH + 0.2,
    COMPLETENESS_MC_MIN,
    COMPLETENESS_MC_MAX,
  );
}

/** First trial magnitude in [2.0, 3.2] reaching the 95% Gutenberg-Richter fit threshold. */
export function estimateMcByGoodnessOfFit(
  magnitudes: Float64Array,
  magnitudeCount: number,
): number | null {
  const binCounts = new Float64Array(MAGNITUDE_BIN_COUNT + 1);
  const cumulativeCounts = new Float64Array(MAGNITUDE_BIN_COUNT + 1);
  for (let index = 0; index < magnitudeCount; index++) {
    const binIndex = Math.round(magnitudes[index] / MAGNITUDE_BIN_WIDTH);
    if (binIndex >= 0 && binIndex < MAGNITUDE_BIN_COUNT) binCounts[binIndex]++;
  }
  for (let binIndex = MAGNITUDE_BIN_COUNT - 1; binIndex >= 0; binIndex--) {
    cumulativeCounts[binIndex] = cumulativeCounts[binIndex + 1] + binCounts[binIndex];
  }

  const minimumBin = Math.round(COMPLETENESS_MC_MIN / MAGNITUDE_BIN_WIDTH);
  const maximumBin = Math.round(COMPLETENESS_MC_MAX / MAGNITUDE_BIN_WIDTH);
  for (let trialBin = minimumBin; trialBin <= maximumBin; trialBin++) {
    const trialMagnitude = trialBin * MAGNITUDE_BIN_WIDTH;
    let magnitudeSum = 0;
    let eventCount = 0;
    for (let index = 0; index < magnitudeCount; index++) {
      if (magnitudes[index] >= trialMagnitude - 1e-9) {
        magnitudeSum += magnitudes[index];
        eventCount++;
      }
    }
    if (eventCount < 200) continue;

    const meanMagnitude = magnitudeSum / eventCount;
    const bValue =
      Math.LOG10E / Math.max(0.05, meanMagnitude - (trialMagnitude - MAGNITUDE_BIN_WIDTH / 2));
    let absoluteError = 0;
    let observedTotal = 0;
    for (let binIndex = trialBin; binIndex < MAGNITUDE_BIN_COUNT; binIndex++) {
      const observed = cumulativeCounts[binIndex];
      if (observed <= 0) break;
      const predicted =
        eventCount * 10 ** (-bValue * (binIndex * MAGNITUDE_BIN_WIDTH - trialMagnitude));
      absoluteError += Math.abs(observed - predicted);
      observedTotal += observed;
    }
    if (
      observedTotal > 0 &&
      1 - absoluteError / observedTotal >= COMPLETENESS_GOODNESS_OF_FIT
    ) {
      return trialMagnitude;
    }
  }
  return null;
}

/** Combines MAXC and GFT95 conservatively: max(MAXC, GFT95). */
export function estimateCompletenessMagnitude(
  magnitudes: Float64Array,
  magnitudeCount: number,
): number {
  const maximumCurvature = estimateMcByMaximumCurvature(magnitudes, magnitudeCount);
  const goodnessOfFit = estimateMcByGoodnessOfFit(magnitudes, magnitudeCount);
  return goodnessOfFit === null ? maximumCurvature : Math.max(maximumCurvature, goodnessOfFit);
}

/**
 * Secondary Mc estimator based on Godano & Petrillo (2023) Delta-a; returns the
 * first trial magnitude where |Delta a| exceeds min(Delta a) + 0.3.
 */
export function estimateMcByDeltaA(
  magnitudes: Float64Array,
  magnitudeCount: number,
): number | null {
  const uniqueSortedMagnitudes = Array.from(
    new Set(Array.from(magnitudes.slice(0, magnitudeCount))),
  ).sort((a, b) => a - b);
  if (uniqueSortedMagnitudes.length < 8) return null;

  const deltaAValues: number[] = [];
  let previousAValue: number | null = null;
  for (const magnitudeThreshold of uniqueSortedMagnitudes) {
    let sum = 0;
    let count = 0;
    for (let index = 0; index < magnitudeCount; index++) {
      if (magnitudes[index] >= magnitudeThreshold - 1e-9) {
        sum += magnitudes[index];
        count++;
      }
    }
    if (count < 30) {
      deltaAValues.push(Number.NaN);
      previousAValue = null;
      continue;
    }
    const meanMagnitude = sum / count;
    const bValue = clamp(
      LOG10_OF_E / Math.max(0.05, meanMagnitude - (magnitudeThreshold - MAGNITUDE_BIN_WIDTH / 2)),
      0.6,
      1.4,
    );
    const aValue = Math.log10(count) + bValue * magnitudeThreshold;
    deltaAValues.push(previousAValue !== null ? Math.abs(aValue - previousAValue) : Number.NaN);
    previousAValue = aValue;
  }

  const validDeltas = deltaAValues.filter((delta) => Number.isFinite(delta));
  if (validDeltas.length === 0) return null;
  const thresholdDeltaA = Math.min(...validDeltas) + 0.3;
  for (let index = 0; index < uniqueSortedMagnitudes.length; index++) {
    if (Number.isFinite(deltaAValues[index]) && deltaAValues[index] > thresholdDeltaA) {
      return clamp(uniqueSortedMagnitudes[index], COMPLETENESS_MC_MIN, COMPLETENESS_MC_MAX);
    }
  }
  return null;
}

/** Global Gutenberg-Richter b-value via the Aki-Utsu (1965) maximum-likelihood estimator. */
export function estimateGlobalBValue(
  magnitudes: Float64Array,
  magnitudeCount: number,
  completenessMagnitude: number,
): number {
  let sumAboveMc = 0;
  let countAboveMc = 0;
  for (let index = 0; index < magnitudeCount; index++) {
    if (magnitudes[index] >= completenessMagnitude - 1e-9) {
      sumAboveMc += magnitudes[index];
      countAboveMc++;
    }
  }
  if (countAboveMc < MINIMUM_EVENTS_FOR_BVALUE) return 0.9;

  const meanMagnitude = sumAboveMc / countAboveMc;
  const shiftedCompleteness = completenessMagnitude - MAGNITUDE_BIN_WIDTH / 2;
  const denominator = Math.max(0.05, meanMagnitude - shiftedCompleteness);
  return clamp(LOG10_OF_E / denominator, BVALUE_MINIMUM, BVALUE_MAXIMUM);
}

/** Gutenberg-Richter a-value: log10(N>=Mc) + b * Mc. */
export function computeAValue(
  eventCountAboveMc: number,
  bValue: number,
  completenessMagnitude: number,
): number {
  return Math.log10(Math.max(1, eventCountAboveMc)) + bValue * completenessMagnitude;
}

/** Expected maximum magnitude from G-R: a / b. */
export function expectedMaximumMagnitude(
  eventCountAboveMc: number,
  bValue: number,
  completenessMagnitude: number,
): number {
  const aValue = computeAValue(eventCountAboveMc, bValue, completenessMagnitude);
  return bValue <= 0 ? completenessMagnitude : aValue / bValue;
}

/** Scales a rate at Mc to a target threshold: 10^(-b * (threshold - Mc)). */
export function gutenbergRichterScaleFactor(
  bValue: number,
  targetThreshold: number,
  completenessMagnitude: number,
): number {
  return 10 ** (-bValue * (targetThreshold - completenessMagnitude));
}

/** G-R upper-bound magnitude clipped to [Mc + 0.3, 8.5]. */
export function computeUpperMagnitudeBound(
  eventCountAboveMc: number,
  bValue: number,
  completenessMagnitude: number,
): number {
  return clamp(
    expectedMaximumMagnitude(eventCountAboveMc, bValue, completenessMagnitude),
    completenessMagnitude + 0.3,
    8.5,
  );
}

/**
 * Local Aki-Utsu b-values from pooled 3x3-neighbourhood sums. Cells with fewer than
 * 100 neighbourhood events receive NaN.
 */
export function computeLocalBValues(
  neighbourhoodMagnitudeSums: Float64Array,
  neighbourhoodMagnitudeCounts: Float64Array,
  completenessMagnitude: number,
): Float64Array {
  const localBValues = new Float64Array(TOTAL_CELL_COUNT);
  for (let cell = 0; cell < TOTAL_CELL_COUNT; cell++) {
    const count = neighbourhoodMagnitudeCounts[cell];
    if (count < MINIMUM_EVENTS_FOR_BVALUE) {
      localBValues[cell] = Number.NaN;
      continue;
    }
    const mean = neighbourhoodMagnitudeSums[cell] / count;
    const denominator = Math.max(
      0.05,
      mean - (completenessMagnitude - MAGNITUDE_BIN_WIDTH / 2),
    );
    localBValues[cell] = clamp(LOG10_OF_E / denominator, BVALUE_MINIMUM, BVALUE_MAXIMUM);
  }
  return localBValues;
}

export {
  LATITUDE_CELL_COUNT,
  LONGITUDE_CELL_COUNT,
  TOTAL_CELL_COUNT,
};
