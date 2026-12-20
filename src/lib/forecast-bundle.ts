/**
 * @fileoverview Forecast bundle versioning, storage prefixes, and runtime validators
 * shared by the cache, service, API route, and browser response validation.
 */
import {
  FORECAST_METHODS,
  MAGNITUDE_THRESHOLDS,
  RECENT_THRESHOLDS,
  SIGNAL_COUNTS,
  type ForecastMatrix,
  type ForecastMethod,
  type ForecastPoint,
  type ForecastResponse,
  type MagnitudeThreshold,
  type RecentEarthquake,
  type RecentThreshold,
} from "./types";

export const FORECAST_MODEL = "multi-method-relative-v3.9";
export const FORECAST_CACHE_PREFIX = "forecasts/daily-v3.9";
export const FORECAST_FILE_PREFIX = "turkiye-earthquake-forecasts-daily-v3.9";

export interface ForecastBundle {
  model: string;
  dayTrt: string;
  cutoffSeconds?: number | null;
  generatedAtUtc: string;
  forecasts: ForecastMatrix;
  recentEarthquakes: Record<RecentThreshold, RecentEarthquake[]>;
  catalogMetadata: {
    dataUpdatedAtUtc: string;
    newestEventAtUtc: string;
    oldestEventAtUtc: string;
    eventCount: number;
    providerStatus: "updated" | "current" | "degraded";
    providerMessage: string;
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function nullableFinite(value: unknown): boolean {
  return value === null || finite(value);
}

const finiteIndicatorKeys = [
  "backgroundRateAnnual",
  "triggeredRateAnnual",
  "totalRateAnnual",
  "clusteringRatio",
  "bValue",
  "completenessMagnitude",
  "nearbyEventCount",
  "observationQuality",
  "energyRatePerYear",
  "historicalLargeEventCount",
  "recurrenceConfidence",
  "rawCompositeScore",
] as const;

const nullableIndicatorKeys = [
  "lastEventMagnitude",
  "daysSinceLastEvent",
  "localBValue",
  "bValueAnomaly",
  "coefficientOfVariation",
  "naturalTimeProgress",
  "rateChangeZValue",
  "magnitudeDeficit",
  "recurrenceProbability30Years",
  "meanRecurrenceYears",
  "recurrenceAperiodicity",
  "yearsSinceLastLargeEvent",
] as const;

function validForecastPoint(
  value: unknown,
  threshold: MagnitudeThreshold,
): value is ForecastPoint {
  const point = asRecord(value);
  const indicators = asRecord(point?.indicators);
  if (!point || !indicators) return false;
  return (
    finite(point.rank) &&
    finite(point.latitude) &&
    finite(point.longitude) &&
    finite(point.radiusKm) &&
    point.threshold === threshold &&
    finite(point.relativeScore) &&
    ["elevated", "notable", "high", "very high"].includes(String(point.signalLevel)) &&
    finiteIndicatorKeys.every((key) => finite(indicators[key])) &&
    nullableIndicatorKeys.every((key) => nullableFinite(indicators[key]))
  );
}

function validRecentEarthquake(value: unknown): value is RecentEarthquake {
  const event = asRecord(value);
  return Boolean(
    event &&
      typeof event.id === "string" &&
      typeof event.occurredAtUtc === "string" &&
      finite(event.longitude) &&
      finite(event.latitude) &&
      finite(event.magnitude) &&
      nullableFinite(event.depthKm) &&
      typeof event.location === "string" &&
      typeof event.source === "string",
  );
}

/** Runtime-validates a cached or bundled forecast bundle against the current model version. */
export function validForecastBundle(
  value: unknown,
  expectedDayTrt?: string,
): value is ForecastBundle {
  const bundle = asRecord(value);
  const metadata = asRecord(bundle?.catalogMetadata);
  const forecasts = asRecord(bundle?.forecasts);
  const recent = asRecord(bundle?.recentEarthquakes);
  if (!bundle || !metadata || !forecasts || !recent) return false;
  if (
    bundle.model !== FORECAST_MODEL ||
    typeof bundle.dayTrt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(bundle.dayTrt) ||
    (expectedDayTrt && bundle.dayTrt !== expectedDayTrt) ||
    typeof bundle.generatedAtUtc !== "string"
  ) {
    return false;
  }
  if (bundle.cutoffSeconds !== undefined && !nullableFinite(bundle.cutoffSeconds)) {
    return false;
  }
  if (
    typeof metadata.dataUpdatedAtUtc !== "string" ||
    typeof metadata.newestEventAtUtc !== "string" ||
    typeof metadata.oldestEventAtUtc !== "string" ||
    !finite(metadata.eventCount) ||
    !["updated", "current", "degraded"].includes(String(metadata.providerStatus)) ||
    typeof metadata.providerMessage !== "string"
  ) {
    return false;
  }
  const validMatrix = FORECAST_METHODS.every((method: ForecastMethod) => {
    const byThreshold = asRecord(forecasts[method]);
    return (
      byThreshold &&
      MAGNITUDE_THRESHOLDS.every((threshold: MagnitudeThreshold) => {
        const byCount = asRecord(byThreshold[threshold]);
        return (
          byCount &&
          SIGNAL_COUNTS.every(
            (count) =>
              Array.isArray(byCount[count]) &&
              (byCount[count] as unknown[]).every((point) =>
                validForecastPoint(point, threshold),
              ),
          )
        );
      })
    );
  });
  return Boolean(
    validMatrix &&
      RECENT_THRESHOLDS.every(
        (threshold: RecentThreshold) =>
          Array.isArray(recent[threshold]) &&
          (recent[threshold] as unknown[]).every(validRecentEarthquake),
      ),
  );
}

/** Validates the public API response shape before browser state accepts it. */
export function validForecastResponse(value: unknown): value is ForecastResponse {
  const response = asRecord(value);
  const metadata = asRecord(response?.metadata);
  if (!response || !metadata) return false;
  if (
    !["memory", "tmp", "bundle"].includes(String(metadata.cache)) ||
    !["ready", "refreshing"].includes(String(metadata.forecastStatus))
  ) {
    return false;
  }
  return validForecastBundle({
    model: FORECAST_MODEL,
    dayTrt: metadata.forecastDayTrt,
    generatedAtUtc: metadata.generatedAtUtc,
    forecasts: response.forecasts,
    recentEarthquakes: response.recentEarthquakes,
    catalogMetadata: {
      dataUpdatedAtUtc: metadata.dataUpdatedAtUtc,
      newestEventAtUtc: metadata.newestEventAtUtc,
      oldestEventAtUtc: metadata.oldestEventAtUtc,
      eventCount: metadata.eventCount,
      providerStatus: metadata.providerStatus,
      providerMessage: metadata.providerMessage,
    },
  });
}
