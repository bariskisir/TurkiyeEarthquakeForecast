/**
 * @fileoverview Public domain and API contracts shared by the forecast engine, services,
 * HTTP route, validators, and dashboard.
 */

export const MAGNITUDE_THRESHOLDS = [5, 6, 7] as const;
export type MagnitudeThreshold = (typeof MAGNITUDE_THRESHOLDS)[number];

export const FORECAST_METHODS = [
  "combined",
  "poisson",
  "etas",
  "triggered",
  "bValue",
  "naturalTime",
  "energy",
  "clustering",
  "recurrence",
] as const;
export type ForecastMethod = (typeof FORECAST_METHODS)[number];

export const MAGNITUDE_INDEPENDENT_FORECAST_METHODS: readonly ForecastMethod[] = [
  "bValue",
  "naturalTime",
  "energy",
  "clustering",
];

/**
 * Reports whether a forecast method depends on the selected target magnitude.
 * Magnitude-independent indicator layers always use the first threshold slot.
 */
export function forecastMethodUsesMagnitude(method: ForecastMethod): boolean {
  return !MAGNITUDE_INDEPENDENT_FORECAST_METHODS.includes(method);
}

export const RECENT_THRESHOLDS = [5, 6, 7, 8] as const;
export type RecentThreshold = (typeof RECENT_THRESHOLDS)[number];

export const SIGNAL_COUNTS = [0, 50] as const;
export type SignalCount = (typeof SIGNAL_COUNTS)[number];

export const RECENT_COUNTS = [10, 50, 100, 150] as const;
export type RecentCount = (typeof RECENT_COUNTS)[number];

export type Theme = "dark" | "light";
export type Locale = "en" | "tr";

/** Normalized earthquake stored in the merged catalogue. */
export interface CatalogEarthquake {
  id?: number;
  eventId?: string;
  seismicId?: string | null;
  occurredAt: string;
  longitude: number;
  latitude: number;
  magnitude: number;
  depthKm?: number | null;
  quality?: string | null;
  source?: string | null;
  sourceCount: number;
  magnitudeSpread: number | null;
  isPrimary: boolean;
}

/** Provider record projected for the latest-earthquakes panel. */
export interface RecentEarthquake {
  id: string;
  occurredAtUtc: string;
  longitude: number;
  latitude: number;
  magnitude: number;
  depthKm: number | null;
  location: string;
  source: string;
}

/** One ranked regional forecast signal and its diagnostic indicators. */
export interface ForecastPoint {
  rank: number;
  latitude: number;
  longitude: number;
  radiusKm: number;
  threshold: MagnitudeThreshold;
  relativeScore: number;
  signalLevel: "elevated" | "notable" | "high" | "very high";
  indicators: {
    backgroundRateAnnual: number;
    triggeredRateAnnual: number;
    totalRateAnnual: number;
    clusteringRatio: number;
    bValue: number;
    completenessMagnitude: number;
    nearbyEventCount: number;
    lastEventMagnitude: number | null;
    daysSinceLastEvent: number | null;
    observationQuality: number;
    /** Spatially-varying Gutenberg-Richter b-value in the local neighbourhood (null if insufficient data). */
    localBValue: number | null;
    /** Positive (globalBValue - localBValue) stress signal. */
    bValueAnomaly: number | null;
    /** Root-energy release rate (J^(1/2) / year), proportional to sqrt(seismic moment rate). */
    energyRatePerYear: number;
    /** Coefficient of variation of inter-event times (> 1 clustered, = 1 Poisson, < 1 quasiperiodic). */
    coefficientOfVariation: number | null;
    /** Gutenberg-Richter-normalised natural-time cycle progress in [0, 1). */
    naturalTimeProgress: number | null;
    /** Rate-change z-value (Habermann beta); positive means accelerating seismicity. */
    rateChangeZValue: number | null;
    /** Difference between Gutenberg-Richter expected M_max and observed M_max. */
    magnitudeDeficit: number | null;
    recurrenceProbability30Years: number | null;
    meanRecurrenceYears: number | null;
    recurrenceAperiodicity: number | null;
    yearsSinceLastLargeEvent: number | null;
    historicalLargeEventCount: number;
    recurrenceConfidence: number;
    /** Raw method score before min-max normalisation to [40, 99]. */
    rawCompositeScore: number;
  };
}

export type ForecastMatrix = Record<
  ForecastMethod,
  Record<MagnitudeThreshold, Record<SignalCount, ForecastPoint[]>>
>;

export interface ForecastResponse {
  forecasts: ForecastMatrix;
  recentEarthquakes: Record<RecentThreshold, RecentEarthquake[]>;
  metadata: {
    generatedAtUtc: string;
    dataUpdatedAtUtc: string;
    newestEventAtUtc: string;
    oldestEventAtUtc: string;
    eventCount: number;
    providerStatus: "updated" | "current" | "degraded";
    providerMessage: string;
    cache: "memory" | "tmp" | "bundle";
    forecastDayTrt: string;
    forecastStatus: "ready" | "refreshing";
  };
}

export interface ForecastErrorResponse {
  error: string;
  code: "FORECAST_UNAVAILABLE";
}
