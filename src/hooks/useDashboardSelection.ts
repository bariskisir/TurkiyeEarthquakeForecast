/**
 * @fileoverview Selection hook: derives the visible forecast slice and recent
 * earthquake list from reducer state and the current API response.
 */
"use client";

import { useMemo, useReducer } from "react";
import {
  forecastMethodUsesMagnitude,
  MAGNITUDE_THRESHOLDS,
  type ForecastResponse,
} from "@/lib/types";
import { dashboardSelectionReducer, initialDashboardSelection } from "@/components/dashboard-state";

export function useDashboardSelection(data: ForecastResponse | null) {
  const [selection, dispatch] = useReducer(
    dashboardSelectionReducer,
    initialDashboardSelection,
  );
  const methodUsesMagnitude = forecastMethodUsesMagnitude(selection.forecastMethod);
  const methodThreshold = methodUsesMagnitude ? selection.threshold : MAGNITUDE_THRESHOLDS[0];
  const selectedForecasts = useMemo(
    () =>
      data?.forecasts[selection.forecastMethod]?.[methodThreshold]?.[selection.signalCount] ?? [],
    [data, methodThreshold, selection.forecastMethod, selection.signalCount],
  );
  const recentEarthquakes = useMemo(
    () => (data?.recentEarthquakes[selection.recentThreshold] ?? []).slice(0, selection.recentCount),
    [data, selection.recentCount, selection.recentThreshold],
  );
  const selectedLocations = useMemo(
    () => recentEarthquakes.filter((event) => selection.selectedRecentIds.has(event.id)),
    [recentEarthquakes, selection.selectedRecentIds],
  );
  const allRecentSelected =
    recentEarthquakes.length > 0 &&
    recentEarthquakes.every((event) => selection.selectedRecentIds.has(event.id));
  return {
    selection,
    dispatch,
    methodUsesMagnitude,
    selectedForecasts,
    recentEarthquakes,
    selectedLocations,
    allRecentSelected,
  };
}
