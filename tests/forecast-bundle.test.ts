/**
 * @fileoverview Runtime validation tests for valid forecast responses.
 */
import { describe, expect, test } from "vitest";
import { FORECAST_MODEL, validForecastBundle, validForecastResponse } from "@/lib/forecast-bundle";
import { createForecastResponse } from "./fixtures/forecast";

describe("forecast runtime validation", () => {
  test("accepts a complete forecast response", () => {
    expect(validForecastResponse(createForecastResponse())).toBe(true);
  });

  test("rejects malformed responses and bundles", () => {
    expect(validForecastResponse({ forecasts: {} })).toBe(false);
    expect(validForecastResponse({ ...createForecastResponse(), metadata: { cache: "memory" } })).toBe(false);
    expect(validForecastBundle({ model: FORECAST_MODEL, dayTrt: "bad" })).toBe(false);
  });
});
