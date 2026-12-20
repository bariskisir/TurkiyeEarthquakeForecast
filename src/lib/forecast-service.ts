/**
 * @fileoverview Forecast service orchestration: builds the full daily matrix once,
 * serves memory/tmp/bundled bundles, falls back to the latest prior day while a new
 * day refreshes in the background, and warms every selector snapshot after midnight.
 */
import { getCatalog, type CatalogResult } from "@/lib/catalog";
import { calculateForecastMatrix } from "@/lib/forecast";
import { createForecastBundleStore, type ForecastBundleStore } from "@/lib/forecast-cache";
import { FORECAST_MODEL, type ForecastBundle } from "@/lib/forecast-bundle";
import {
  calculationCutoffSeconds,
  calculationDateKey,
  calculationDateOptions,
  parseCatalogUtc,
  secondsToIso,
  turkiyeDay,
} from "@/lib/time";
import {
  FORECAST_METHODS,
  MAGNITUDE_THRESHOLDS,
  RECENT_THRESHOLDS,
  SIGNAL_COUNTS,
  type ForecastResponse,
  type RecentEarthquake,
  type RecentThreshold,
} from "@/lib/types";

export interface ForecastServiceDependencies {
  catalog?: { getCatalog: () => Promise<CatalogResult> };
  store?: ForecastBundleStore;
  calculateMatrix?: typeof calculateForecastMatrix;
  now?: () => Date;
  defer?: (task: () => Promise<void>) => void;
  log?: (entry: Record<string, unknown>) => void;
}

/**
 * Creates the forecast service with injected catalogue, cache store, calculator,
 * clock, deferral, and logging dependencies so every path is deterministic in tests.
 */
export function createForecastService(dependencies: ForecastServiceDependencies = {}) {
  const catalog = dependencies.catalog ?? { getCatalog };
  const store = dependencies.store ?? createForecastBundleStore();
  const calculateMatrix = dependencies.calculateMatrix ?? calculateForecastMatrix;
  const now = dependencies.now ?? (() => new Date());
  const defer = dependencies.defer ?? ((task: () => Promise<void>) => void task());
  let memoryBundle: ForecastBundle | null = null;
  let calculation: { dayTrt: string; promise: Promise<ForecastBundle> } | null = null;

  /** Computes, persists, and logs one bundle for the given day key and optional cutoff. */
  async function buildBundle(
    dayKey: string,
    cutoffSeconds: number | null,
  ): Promise<ForecastBundle> {
    const started = Date.now();
    const snapshot = await catalog.getCatalog();
    if (snapshot.metadata.providerStatus === "degraded") {
      throw new Error(snapshot.metadata.providerMessage);
    }
    const referenceDate = now();
    const events =
      cutoffSeconds === null
        ? snapshot.events
        : snapshot.events.filter((event) => parseCatalogUtc(event.occurredAt) < cutoffSeconds);
    const referenceTimestamp =
      cutoffSeconds === null
        ? Math.floor(referenceDate.getTime() / 1_000)
        : events.length > 0
          ? parseCatalogUtc(events[0].occurredAt)
          : cutoffSeconds;
    const forecasts = calculateMatrix(events, {
      referenceTimestamp,
      methods: FORECAST_METHODS,
      thresholds: MAGNITUDE_THRESHOLDS,
      counts: SIGNAL_COUNTS,
    });
    const recentEarthquakes =
      cutoffSeconds === null
        ? snapshot.recentEarthquakes
        : (Object.fromEntries(
            RECENT_THRESHOLDS.map((threshold: RecentThreshold) => [
              threshold,
              snapshot.recentEarthquakes[threshold].filter(
                (event: RecentEarthquake) =>
                  Date.parse(event.occurredAtUtc) < cutoffSeconds * 1_000,
              ),
            ]),
          ) as Record<RecentThreshold, RecentEarthquake[]>);
    const newest = events[0] ?? snapshot.events[0];
    const oldest = events.at(-1) ?? newest;
    const bundle: ForecastBundle = {
      model: FORECAST_MODEL,
      dayTrt: dayKey,
      cutoffSeconds: cutoffSeconds ?? null,
      generatedAtUtc: referenceDate.toISOString(),
      forecasts,
      recentEarthquakes,
      catalogMetadata: {
        dataUpdatedAtUtc: snapshot.metadata.dataUpdatedAtUtc,
        newestEventAtUtc: secondsToIso(parseCatalogUtc(newest.occurredAt)),
        oldestEventAtUtc: secondsToIso(parseCatalogUtc(oldest.occurredAt)),
        eventCount: events.length,
        providerStatus: snapshot.metadata.providerStatus,
        providerMessage: snapshot.metadata.providerMessage,
      },
    };
    const stored = await store.write(bundle);
    dependencies.log?.({
      event: "forecast_generated",
      dayTrt: dayKey,
      eventCount: stored.catalogMetadata.eventCount,
      durationMs: Date.now() - started,
    });
    return stored;
  }

  /** Deduplicates concurrent calculations for one day and optionally remembers the latest bundle. */
  function calculateBundle(
    dayKey: string,
    remember: boolean,
    latest: boolean,
  ): Promise<ForecastBundle> {
    if (calculation?.dayTrt === dayKey) return calculation.promise;
    const cutoffSeconds = latest ? null : calculationCutoffSeconds(dayKey);
    const promise = store
      .runExclusive(dayKey, () => buildBundle(dayKey, cutoffSeconds))
      .then((bundle) => {
        if (remember || memoryBundle === null || bundle.dayTrt > memoryBundle.dayTrt) {
          memoryBundle = bundle;
        }
        return bundle;
      })
      .finally(() => {
        if (calculation?.dayTrt === dayKey) calculation = null;
      });
    calculation = { dayTrt: dayKey, promise };
    return promise;
  }

  /**
   * Defers the daily calculation and background warming of every selector option
   * (historical years/ranges, current-year months, and the current day).
   */
  function deferRefresh(dayTrt: string): void {
    defer(async () => {
      await calculateBundle(dayTrt, true, true)
        .then(() => undefined)
        .catch(() => undefined);
      const year = Number(dayTrt.slice(0, 4));
      const month = Number(dayTrt.slice(5, 7));
      const yearKeys = calculationDateOptions(dayTrt)
        .map((option) => calculationDateKey(option, dayTrt))
        .filter((key): key is string => key !== null);
      const monthKeys = Array.from(
        { length: month },
        (_, index) => `${year}-${String(index + 1).padStart(2, "0")}-01`,
      );
      for (const key of new Set([...yearKeys, ...monthKeys])) {
        await calculateBundle(key, false, false)
          .then(() => undefined)
          .catch(() => undefined);
      }
    });
  }

  /** Resolves memory, stored, or stale bundles for a day key. */
  async function getBundle(
    dayKey: string,
    latest: boolean,
  ): Promise<{
    bundle: ForecastBundle;
    cache: ForecastResponse["metadata"]["cache"];
    refreshing: boolean;
  }> {
    const expectedCutoff = latest ? null : calculationCutoffSeconds(dayKey);
    const matches = (candidate: ForecastBundle | null): candidate is ForecastBundle =>
      candidate !== null && (candidate.cutoffSeconds ?? null) === expectedCutoff;

    if (matches(memoryBundle) && memoryBundle.dayTrt === dayKey) {
      return { bundle: memoryBundle, cache: "memory", refreshing: false };
    }
    const stored = await store.read(dayKey);
    if (stored) {
      memoryBundle = stored.bundle;
      return { bundle: stored.bundle, cache: stored.cache, refreshing: false };
    }
    if (latest) {
      const stale =
        matches(memoryBundle) && memoryBundle.dayTrt < dayKey
          ? memoryBundle
          : ((await store.findLatest(dayKey))?.bundle ?? null);
      if (matches(stale)) {
        deferRefresh(dayKey);
        return { bundle: stale, cache: "tmp", refreshing: true };
      }
      const bundle = await calculateBundle(dayKey, true, true);
      deferRefresh(dayKey);
      return { bundle, cache: "memory", refreshing: false };
    }
    return {
      bundle: await calculateBundle(dayKey, false, false),
      cache: "memory",
      refreshing: false,
    };
  }

  /** Returns the public forecast response for a selector value or the latest day. */
  async function getForecast(date?: string): Promise<ForecastResponse> {
    const started = Date.now();
    const today = turkiyeDay(now());
    const option = date && date.length ? date : today;
    const dayKey = calculationDateKey(option, today);
    if (!dayKey) throw new Error(`Unsupported calculation date: ${option}`);
    const latest = dayKey === today;
    const { bundle, cache, refreshing } = await getBundle(dayKey, latest);
    dependencies.log?.({
      event: "forecast_served",
      dayTrt: dayKey,
      servedDayTrt: bundle.dayTrt,
      cache,
      refreshing,
      durationMs: Date.now() - started,
    });
    return {
      forecasts: bundle.forecasts,
      recentEarthquakes: bundle.recentEarthquakes,
      metadata: {
        generatedAtUtc: bundle.generatedAtUtc,
        ...bundle.catalogMetadata,
        cache,
        forecastDayTrt: bundle.dayTrt,
        forecastStatus: refreshing ? "refreshing" : "ready",
      },
    };
  }

  return { getForecast };
}
