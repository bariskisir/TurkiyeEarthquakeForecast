/**
 * @fileoverview Server-side Sismik Harita API client with 28-day refresh windows,
 * bounded retries with exponential backoff, and rate-limit pass-through.
 */
import { MILLISECONDS_PER_DAY } from "@/lib/time";
import type { RawCatalogEarthquake } from "./domain";

interface ApiResponse {
  status?: string;
  earthquakes?: unknown[];
  message?: string;
}

export interface SismikHaritaClientOptions {
  fetcher?: typeof fetch;
  now?: () => Date;
  sleep?: (milliseconds: number) => Promise<void>;
  apiKey?: string;
}

const API_URL = "https://sismikharita.com/api.php";
const API_LIMIT = 1_000_000;
const API_WINDOW_DAYS = 28;

function responseBody(value: unknown): ApiResponse | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const body = value as Record<string, unknown>;
  return {
    status: typeof body.status === "string" ? body.status : undefined,
    earthquakes: Array.isArray(body.earthquakes) ? body.earthquakes : undefined,
    message: typeof body.message === "string" ? body.message : undefined,
  };
}

/**
 * Creates the Sismik Harita client. `fetchLatestEvents(startTimestamp)` walks from
 * the start of the start timestamp's UTC day through today in at most 28-day windows.
 */
export function createSismikHaritaClient(options: SismikHaritaClientOptions = {}) {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? (() => new Date());
  const sleep =
    options.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));

  async function fetchWindow(
    dateFrom: string,
    dateTo: string,
    attempt = 0,
  ): Promise<RawCatalogEarthquake[]> {
    const parameters = new URLSearchParams({
      date_from: dateFrom,
      date_to: dateTo,
      limit: String(API_LIMIT),
    });
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": "TurkiyeEarthquakeForecast/2.0",
    };
    if (options.apiKey) headers.Authorization = `Bearer ${options.apiKey}`;
    try {
      const response = await fetcher(`${API_URL}?${parameters}`, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(20_000),
      });
      if (!response.ok) throw new Error(`Sismik Harita returned HTTP ${response.status}`);
      const body = responseBody(await response.json());
      if (body?.status !== "success" || !body.earthquakes) {
        throw new Error(body?.message ?? "Sismik Harita response did not include earthquakes.");
      }
      return body.earthquakes as RawCatalogEarthquake[];
    } catch (error) {
      if (attempt >= 2 || (error instanceof Error && error.message.includes("HTTP 429"))) {
        throw error;
      }
      await sleep(500 * 2 ** attempt);
      return fetchWindow(dateFrom, dateTo, attempt + 1);
    }
  }

  /** Fetches changed/recent events in bounded ≤28-day windows from start through today. */
  async function fetchLatestEvents(startTimestamp: number): Promise<RawCatalogEarthquake[]> {
    let cursor = Date.parse(
      `${new Date(startTimestamp * 1_000).toISOString().slice(0, 10)}T00:00:00Z`,
    );
    const today = Date.parse(`${now().toISOString().slice(0, 10)}T00:00:00Z`);
    const events: RawCatalogEarthquake[] = [];
    while (cursor <= today) {
      const windowEnd = Math.min(today, cursor + (API_WINDOW_DAYS - 1) * MILLISECONDS_PER_DAY);
      events.push(
        ...(await fetchWindow(
          new Date(cursor).toISOString().slice(0, 10),
          new Date(windowEnd).toISOString().slice(0, 10),
        )),
      );
      cursor = windowEnd + MILLISECONDS_PER_DAY;
    }
    return events;
  }

  return { fetchLatestEvents };
}
