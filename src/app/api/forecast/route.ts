/**
 * @fileoverview Thin HTTP adapter for GET /api/forecast: validates request modifiers
 * and calculation dates, derives a Türkiye-midnight-aligned CDN cache lifetime, and
 * maps failures to the stable public error contract.
 */
import { after, NextResponse } from "next/server";
import { createForecastService } from "@/lib/forecast-service";
import { calculationDateKey, secondsUntilNextTurkiyeDay, turkiyeDay } from "@/lib/time";
import type { ForecastErrorResponse, ForecastResponse } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const privateNoStoreHeaders = { "Cache-Control": "private, no-store, max-age=0" };
const HISTORICAL_CACHE_SECONDS = 30 * 24 * 60 * 60;

/** Rejects query/header modifiers that could fragment CDN caching without changing content. */
function unsupportedRequest(request: Request): boolean {
  const parameters = [...new URL(request.url).searchParams.entries()];
  if (parameters.length > 1) return true;
  if (parameters.length === 1 && parameters[0][0] !== "date") return true;
  if (parameters.length === 1 && !parameters[0][1]) return true;
  return request.headers.has("authorization") || request.headers.has("range");
}

const service = createForecastService({
  defer: (task) => after(task),
  log: (entry) => console.info(JSON.stringify(entry)),
});

/**
 * Creates a forecast request handler with injected reader and clock for deterministic
 * route tests while the exported GET uses the production service.
 */
export function createForecastHandler(
  reader: { getForecast: (date?: string) => Promise<ForecastResponse> },
  now: () => Date = () => new Date(),
) {
  return async function forecastHandler(request: Request): Promise<NextResponse> {
    if (unsupportedRequest(request)) {
      return NextResponse.json(
        { error: "Unsupported request modifiers.", code: "INVALID_REQUEST" },
        { status: 400, headers: privateNoStoreHeaders },
      );
    }
    const today = turkiyeDay(now());
    const date = new URL(request.url).searchParams.get("date") ?? today;
    if (calculationDateKey(date, today) === null) {
      return NextResponse.json(
        { error: "Unsupported calculation date.", code: "INVALID_REQUEST" },
        { status: 400, headers: privateNoStoreHeaders },
      );
    }
    try {
      const response = await reader.getForecast(date);
      const latest = date === today;
      const ttl =
        latest && response.metadata.forecastStatus === "refreshing"
          ? 0
          : latest
            ? secondsUntilNextTurkiyeDay(now())
            : HISTORICAL_CACHE_SECONDS;
      return NextResponse.json(response, {
        headers: {
          "Cache-Control": "private, no-store, max-age=0",
          "CDN-Cache-Control": `max-age=${ttl}, stale-while-revalidate=300`,
          "Vercel-CDN-Cache-Control": `max-age=${ttl}, stale-while-revalidate=300`,
        },
      });
    } catch {
      const response: ForecastErrorResponse = {
        error: "Forecast generation failed.",
        code: "FORECAST_UNAVAILABLE",
      };
      return NextResponse.json(response, { status: 500, headers: privateNoStoreHeaders });
    }
  };
}

export const GET = createForecastHandler(service);
