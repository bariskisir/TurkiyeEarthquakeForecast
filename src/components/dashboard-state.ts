/**
 * @fileoverview Dashboard selection state reducer: threshold, forecast method,
 * signal count, recent-earthquake filters, and map-selected recent event ids.
 */
import type {
  ForecastMethod,
  MagnitudeThreshold,
  RecentCount,
  RecentThreshold,
  SignalCount,
} from "@/lib/types";

export interface DashboardSelectionState {
  threshold: MagnitudeThreshold;
  forecastMethod: ForecastMethod;
  signalCount: SignalCount;
  recentThreshold: RecentThreshold;
  recentCount: RecentCount;
  selectedRecentIds: Set<string>;
}

export type DashboardSelectionAction =
  | { type: "threshold"; value: MagnitudeThreshold }
  | { type: "method"; value: ForecastMethod }
  | { type: "signalCount"; value: SignalCount }
  | { type: "recentThreshold"; value: RecentThreshold }
  | { type: "recentCount"; value: RecentCount }
  | { type: "toggleRecent"; id: string }
  | { type: "toggleAllRecent"; ids: string[] };

export const initialDashboardSelection: DashboardSelectionState = {
  threshold: 7,
  forecastMethod: "combined",
  signalCount: 50,
  recentThreshold: 5,
  recentCount: 10,
  selectedRecentIds: new Set(),
};

/**
 * Pure reducer that keeps method/threshold combinations valid:
 * historical recurrence requires M6+/M7+, so choosing M5+ falls back to combined
 * and choosing recurrence while at M5+ keeps combined.
 */
export function dashboardSelectionReducer(
  state: DashboardSelectionState,
  action: DashboardSelectionAction,
): DashboardSelectionState {
  if (action.type === "threshold") {
    return {
      ...state,
      threshold: action.value,
      forecastMethod:
        action.value === 5 && state.forecastMethod === "recurrence"
          ? "combined"
          : state.forecastMethod,
    };
  }
  if (action.type === "method") {
    return {
      ...state,
      forecastMethod:
        action.value === "recurrence" && state.threshold === 5 ? "combined" : action.value,
    };
  }
  if (action.type === "signalCount") return { ...state, signalCount: action.value };
  if (action.type === "recentThreshold") return { ...state, recentThreshold: action.value };
  if (action.type === "recentCount") return { ...state, recentCount: action.value };

  const selectedRecentIds = new Set(state.selectedRecentIds);
  if (action.type === "toggleRecent") {
    if (selectedRecentIds.has(action.id)) selectedRecentIds.delete(action.id);
    else selectedRecentIds.add(action.id);
  } else {
    const allSelected =
      action.ids.length > 0 && action.ids.every((id) => selectedRecentIds.has(id));
    for (const id of action.ids) {
      if (allSelected) selectedRecentIds.delete(id);
      else selectedRecentIds.add(id);
    }
  }
  return { ...state, selectedRecentIds };
}
