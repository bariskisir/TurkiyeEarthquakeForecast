/**
 * @fileoverview ETAS intensity field: Utsu productivity, tapered Omori-Utsu temporal
 * decay, magnitude-scaled power-law spatial kernel, Gaussian-smoothed background
 * intensity, and aggregate triggered intensity on the model grid.
 */
import { SECONDS_PER_DAY } from "@/lib/time";
import {
  BACKGROUND_GAUSSIAN_NORM,
  BACKGROUND_H_SQUARED,
  CELL_DEGREES,
  DEGREES_TO_RADIANS,
  DUAL_ALPHA_CROSSOVER_H,
  DUAL_ALPHA_ENABLED,
  ETAS_ALPHA,
  ETAS_ALPHA_LONG_TERM,
  ETAS_ALPHA_SHORT_TERM,
  ETAS_PRODUCTIVITY_K,
  ETAS_TAU_DAYS,
  ETAS_TRIGGER_LOOKBACK_DAYS,
  LATITUDE_CELL_COUNT,
  LATITUDE_MINIMUM,
  LONGITUDE_CELL_COUNT,
  LONGITUDE_MINIMUM,
  OMORI_C_DAYS,
  OMORI_P,
  SPATIAL_D0_KM,
  SPATIAL_GAMMA,
  SPATIAL_Q,
  TOTAL_CELL_COUNT,
} from "./config";
import { flatDistanceKm, precomputeCellAreas } from "./geometry";
import { clamp } from "./numeric";
import type { PreparedEvent } from "./types";

/** Utsu productivity k(M) = K * exp(alpha * (M - Mc)). */
export function utsuProductivity(
  magnitude: number,
  completenessMagnitude: number,
  alpha: number = ETAS_ALPHA,
): number {
  return ETAS_PRODUCTIVITY_K * Math.exp(alpha * (magnitude - completenessMagnitude));
}

/** Dual-memory productivity using alpha_short for recent and alpha_long for older parents. */
export function utsuProductivityDual(
  magnitude: number,
  completenessMagnitude: number,
  eventIndex: number,
  parentIndex: number,
  bValue: number,
): number {
  const crossoverCount = Math.round(
    DUAL_ALPHA_CROSSOVER_H * 10 ** (-bValue * completenessMagnitude),
  );
  const isRecent = eventIndex - parentIndex <= crossoverCount;
  return utsuProductivity(
    magnitude,
    completenessMagnitude,
    isRecent ? ETAS_ALPHA_SHORT_TERM : ETAS_ALPHA_LONG_TERM,
  );
}

/** Tapered Omori-Utsu PDF at deltaDays after the parent, in events per day. */
export function omoriUtsuPDF(deltaDays: number): number {
  const safeDelta = Math.max(0, deltaDays);
  let value = ((OMORI_P - 1) / OMORI_C_DAYS) * (1 + safeDelta / OMORI_C_DAYS) ** -OMORI_P;
  if (ETAS_TAU_DAYS > 0 && ETAS_TAU_DAYS < Infinity) {
    value *= Math.exp(-safeDelta / ETAS_TAU_DAYS);
  }
  return value;
}

/** Squared characteristic aftershock radius d(M)^2, clamped to [1, 400] km before squaring. */
export function characteristicRadiusSquared(deltaMAboveMc: number): number {
  const dScale = clamp(SPATIAL_D0_KM * Math.exp(SPATIAL_GAMMA * deltaMAboveMc), 1, 400);
  return dScale * dScale;
}

/** Power-law spatial kernel density per km². */
export function spatialKernelPDF(
  distanceSquared: number,
  characteristicRadiusSquared: number,
): number {
  const ratio = 1 + distanceSquared / characteristicRadiusSquared;
  return (
    ((SPATIAL_Q - 1) / (Math.PI * characteristicRadiusSquared)) *
    ratio ** -SPATIAL_Q
  );
}

/** Kernel mass assigned to one cell, clamped to at most 1. */
export function spatialFractionInCell(
  cellAreaKm2: number,
  distanceSquared: number,
  characteristicRadiusSquared: number,
): number {
  return Math.min(1, cellAreaKm2 * spatialKernelPDF(distanceSquared, characteristicRadiusSquared));
}

/**
 * Builds the declustered, quality-weighted Gaussian background rate per cell per day
 * at completeness magnitude Mc.
 */
export function buildBackgroundIntensity(
  backgroundEvents: PreparedEvent[],
  catalogueSpanDays: number,
): Float64Array {
  const cellAreas = precomputeCellAreas();
  const backgroundNorm = BACKGROUND_GAUSSIAN_NORM;
  const denominator = 2 * BACKGROUND_H_SQUARED;
  const intensity = new Float64Array(TOTAL_CELL_COUNT);

  const cosineLatitudes = new Float64Array(LATITUDE_CELL_COUNT);
  for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
    cosineLatitudes[row] = Math.cos(
      (LATITUDE_MINIMUM + (row + 0.5) * CELL_DEGREES) * DEGREES_TO_RADIANS,
    );
  }

  for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
    const centreLatitude = LATITUDE_MINIMUM + (row + 0.5) * CELL_DEGREES;
    const cellArea = cellAreas[row];
    const cosineLat = cosineLatitudes[row];

    for (let col = 0; col < LONGITUDE_CELL_COUNT; col++) {
      const centreLongitude = LONGITUDE_MINIMUM + (col + 0.5) * CELL_DEGREES;
      let kernelSum = 0;

      for (const event of backgroundEvents) {
        const deltaLat = centreLatitude - event.latitude;
        if (deltaLat > 3.5 || deltaLat < -3.5) continue;
        const deltaLon = centreLongitude - event.longitude;
        if (deltaLon > 4.5 || deltaLon < -4.5) continue;
        const distanceSquared = flatDistanceKm(deltaLat, deltaLon, cosineLat) ** 2;
        kernelSum += event.quality * Math.exp(-distanceSquared / denominator);
      }

      intensity[row * LONGITUDE_CELL_COUNT + col] =
        (cellArea * kernelSum * backgroundNorm) / catalogueSpanDays;
    }
  }
  return intensity;
}

/**
 * Aggregates triggered rate per cell per day at Mc from all events above Mc within
 * the 730-day lookback. Each parent's spatial weights are renormalised across grid cells.
 */
export function buildTriggeredIntensity(
  allEventsAboveMc: PreparedEvent[],
  completenessMagnitude: number,
  globalBValue: number,
  currentTimestamp: number,
): Float64Array {
  const cellAreas = precomputeCellAreas();
  const triggered = new Float64Array(TOTAL_CELL_COUNT);

  const cosineLatitudes = new Float64Array(LATITUDE_CELL_COUNT);
  for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
    cosineLatitudes[row] = Math.cos(
      (LATITUDE_MINIMUM + (row + 0.5) * CELL_DEGREES) * DEGREES_TO_RADIANS,
    );
  }

  const eventCount = allEventsAboveMc.length;
  const cachedCharacteristicRadiusSquared = new Float64Array(eventCount);
  const cachedDeltaDays = new Float64Array(eventCount);
  for (let eventIndex = 0; eventIndex < eventCount; eventIndex++) {
    const event = allEventsAboveMc[eventIndex];
    cachedCharacteristicRadiusSquared[eventIndex] = characteristicRadiusSquared(
      event.magnitude - completenessMagnitude,
    );
    cachedDeltaDays[eventIndex] = Math.max(
      0,
      (currentTimestamp - event.timestamp) / SECONDS_PER_DAY,
    );
  }

  const cellWeights = new Float64Array(TOTAL_CELL_COUNT);
  const touchedCells: number[] = [];

  for (let eventIndex = 0; eventIndex < eventCount; eventIndex++) {
    const event = allEventsAboveMc[eventIndex];
    if (cachedDeltaDays[eventIndex] > ETAS_TRIGGER_LOOKBACK_DAYS) continue;
    const productivity = DUAL_ALPHA_ENABLED
      ? utsuProductivityDual(
          event.magnitude,
          completenessMagnitude,
          eventCount - 1,
          eventIndex,
          globalBValue,
        )
      : utsuProductivity(event.magnitude, completenessMagnitude);
    const eventRate =
      productivity * omoriUtsuPDF(cachedDeltaDays[eventIndex]) * event.quality;
    if (eventRate <= 0) continue;

    const characteristicSquared = cachedCharacteristicRadiusSquared[eventIndex];
    let spatialWeightTotal = 0;
    touchedCells.length = 0;

    for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
      const centreLatitude = LATITUDE_MINIMUM + (row + 0.5) * CELL_DEGREES;
      const deltaLat = centreLatitude - event.latitude;
      if (deltaLat > 3.5 || deltaLat < -3.5) continue;
      const cellArea = cellAreas[row];
      const cosineLat = cosineLatitudes[row];

      for (let col = 0; col < LONGITUDE_CELL_COUNT; col++) {
        const centreLongitude = LONGITUDE_MINIMUM + (col + 0.5) * CELL_DEGREES;
        const deltaLon = centreLongitude - event.longitude;
        if (deltaLon > 4.5 || deltaLon < -4.5) continue;
        const distanceSquared = flatDistanceKm(deltaLat, deltaLon, cosineLat) ** 2;
        const weight = Math.min(
          1,
          cellArea * spatialKernelPDF(distanceSquared, characteristicSquared),
        );
        const cell = row * LONGITUDE_CELL_COUNT + col;
        cellWeights[cell] = weight;
        touchedCells.push(cell);
        spatialWeightTotal += weight;
      }
    }

    if (spatialWeightTotal <= 0) continue;
    for (const cell of touchedCells) {
      triggered[cell] += (eventRate * cellWeights[cell]) / spatialWeightTotal;
    }
  }
  return triggered;
}
