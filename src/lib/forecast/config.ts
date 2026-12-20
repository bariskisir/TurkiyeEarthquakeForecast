/**
 * @fileoverview Model constants for the deterministic catalogue-only ETAS forecast engine:
 * grid geometry, kernels, calibration windows, declustering windows, scoring weights,
 * and recurrence settings. Changing these values changes the model.
 */
import type { MagnitudeThreshold } from "@/lib/types";
import { DAYS_PER_YEAR, SECONDS_PER_DAY } from "@/lib/time";

// Grid: 0.5-degree cells covering Türkiye and neighbouring regions.
export const LATITUDE_MINIMUM = 34;
export const LATITUDE_MAXIMUM = 43;
export const LONGITUDE_MINIMUM = 24;
export const LONGITUDE_MAXIMUM = 46;
export const CELL_DEGREES = 0.5;
export const LATITUDE_CELL_COUNT = Math.ceil((LATITUDE_MAXIMUM - LATITUDE_MINIMUM) / CELL_DEGREES);
export const LONGITUDE_CELL_COUNT = Math.ceil((LONGITUDE_MAXIMUM - LONGITUDE_MINIMUM) / CELL_DEGREES);
export const TOTAL_CELL_COUNT = LATITUDE_CELL_COUNT * LONGITUDE_CELL_COUNT;

// Geodetic constants.
export const KILOMETRES_PER_DEGREE = 111.195;
export const DEGREES_TO_RADIANS = Math.PI / 180;
export const LOG10_OF_E = Math.LOG10E;

// ETAS productivity and temporal/spatial kernels.
export const ETAS_PRODUCTIVITY_K = 0.15;
export const ETAS_ALPHA = 1.5;
export const ETAS_ALPHA_SHORT_TERM = 2.0;
export const ETAS_ALPHA_LONG_TERM = 1.4;
export const DUAL_ALPHA_ENABLED = false;
export const DUAL_ALPHA_CROSSOVER_H = 2e5;
export const OMORI_C_DAYS = 0.05;
export const OMORI_P = 1.1;
export const ETAS_TAU_DAYS = 100;
export const ETAS_TRIGGER_LOOKBACK_DAYS = 730;
export const SPATIAL_Q = 1.5;
export const SPATIAL_D0_KM = 1.2;
export const SPATIAL_GAMMA = 0.5;

// Gaussian background kernel and centroid decay.
export const BACKGROUND_BANDWIDTH_KM = 25;
export const BACKGROUND_H_SQUARED = BACKGROUND_BANDWIDTH_KM * BACKGROUND_BANDWIDTH_KM;
export const BACKGROUND_GAUSSIAN_NORM = 1 / (2 * Math.PI * BACKGROUND_H_SQUARED);
export const CENTROID_DECAY_YEARS = 15;
export const CENTROID_DECAY_SECONDS = CENTROID_DECAY_YEARS * DAYS_PER_YEAR * SECONDS_PER_DAY;

// Gutenberg-Richter and completeness estimation.
export const MAGNITUDE_BIN_WIDTH = 0.1;
export const MAGNITUDE_BIN_COUNT = 100;
export const COMPLETENESS_MC_MIN = 2.0;
export const COMPLETENESS_MC_MAX = 3.2;
export const BVALUE_MINIMUM = 0.6;
export const BVALUE_MAXIMUM = 1.4;
export const MINIMUM_EVENTS_FOR_BVALUE = 100;
export const COMPLETENESS_GOODNESS_OF_FIT = 0.95;
export const CALIBRATION_WINDOW_YEARS = 10;
export const INDICATOR_WINDOW_YEARS = 5;

// Gardner-Knopoff (1974) space-time declustering windows.
/** Distance window in km for a parent event of the given magnitude. */
export function gardnerKnopoffDistanceKm(magnitude: number): number {
  return 10 ** (0.1238 * magnitude + 0.983);
}

/** Time window in days for a parent event of the given magnitude. */
export function gardnerKnopoffTimeDays(magnitude: number): number {
  return magnitude >= 6.5
    ? 10 ** (0.032 * magnitude + 2.7389)
    : 10 ** (0.5409 * magnitude - 0.547);
}

// Seismicity indicators.
export const RATE_CHANGE_RECENT_WINDOW_DAYS = 365;
export const MINIMUM_GAPS_FOR_CV = 3;
export const NOWCAST_M_SMALL = 3.0;
export const NOWCAST_M_TARGET = 5.0;

// Hanks & Kanamori magnitude-energy relation.
export const ENERGY_EXPONENT_M = 1.5;
export const ENERGY_CONSTANT = 4.8;
export const SQRT_ENERGY_EXPONENT_M = 0.75;
export const SQRT_ENERGY_CONSTANT = 2.4;

export interface ScoringWeights {
  bValueAnomaly: number;
  naturalTime: number;
  energyRate: number;
  coefficientOfVariation: number;
  largeEventRecurrence: number;
}

// Threshold-dependent composite weights.
export const SCORING_WEIGHTS: Record<MagnitudeThreshold, ScoringWeights> = {
  5: { bValueAnomaly: 0.03, naturalTime: 0.05, energyRate: 0.04, coefficientOfVariation: 0.12, largeEventRecurrence: 0 },
  6: { bValueAnomaly: 0.07, naturalTime: 0.09, energyRate: 0.06, coefficientOfVariation: 0.06, largeEventRecurrence: 0.5 },
  7: { bValueAnomaly: 0.14, naturalTime: 0.14, energyRate: 0.10, coefficientOfVariation: 0.02, largeEventRecurrence: 1 },
};

// Long-term independent mainshock repeat model.
export const LARGE_EVENT_RECURRENCE_HORIZON_YEARS = 30;
export const LARGE_EVENT_RECURRENCE_CONFIG = {
  6: { startYear: 0, radiusKm: 75, minimumSequenceGapYears: 2 },
  7: { startYear: 0, radiusKm: 110, minimumSequenceGapYears: 3 },
} as const;
export const LARGE_EVENT_RECURRENCE_MINIMUM_EVENTS = 3;
export const LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR = 0.6;
export const LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR_SIZE = 3;

// Display score range, density separation, and influence radii.
export const SCORE_MINIMUM = 40;
export const SCORE_MAXIMUM = 99;
export const MIN_CANDIDATE_SEPARATION_CELLS = 1.8;
export const INFLUENCE_RADIUS_KM: Record<MagnitudeThreshold, number> = {
  5: 75,
  6: 120,
  7: 180,
};
export const ADAPTIVE_BANDWIDTH_NEIGHBOURS = 0;
export const DEFAULT_FORECAST_COUNT = 50;
export const DISPLAY_SCORE_REFERENCE_COUNT = 50;
