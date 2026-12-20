/**
 * @fileoverview Internal data structures passed between forecast pipeline stages.
 */

/** Event prepared for the forecast pipeline with parsed timestamp and quality weight. */
export interface PreparedEvent {
  /** Unix timestamp (seconds UTC) of occurrence. */
  timestamp: number;
  latitude: number;
  longitude: number;
  magnitude: number;
  /** Observation quality weight in [0.1, 1.0]. */
  quality: number;
  /** False when flagged as an aftershock by Gardner-Knopoff declustering. */
  isBackground: boolean;
}

/** Per-cell statistics accumulated in one pass over complete catalogue events. */
export interface CellAccumulator {
  latitudeWeighted: number;
  longitudeWeighted: number;
  centroidWeight: number;
  magnitudeSum: number;
  magnitudeCount: number;
  qualityWeightedCount: number;
  simpleCount: number;
  lastEventTimestamp: number;
  lastEventMagnitude: number;
  sqrtEnergySum: number;
  recentWindowEventCount: number;
  fullWindowEventCount: number;
}

export interface LargeEventRecurrenceEstimate {
  probability30Years: number | null;
  meanIntervalYears: number | null;
  aperiodicity: number | null;
  yearsSinceLastEvent: number | null;
  eventCount: number;
  confidence: number;
  score: number;
}

/** Fully built per-cell field shared by every method and threshold ranking. */
export interface BaseCellField {
  gridRow: number;
  gridCol: number;

  backgroundRatePerDay: number;
  triggeredRatePerDay: number;
  totalRatePerDay: number;

  latitude: number;
  longitude: number;

  globalMc: number;
  globalBValue: number;
  localBValue: number | null;
  bValueAnomaly: number | null;

  catalogueSpanDays: number;
  maximumMagnitude: number;

  qualityWeightedCount: number;
  meanQuality: number;

  lastEventTimestamp: number;
  lastEventMagnitude: number | null;
  daysSinceLastEvent: number | null;

  energyRatePerYear: number;
  coefficientOfVariation: number | null;
  naturalTimeProgress: number | null;
  rateChangeZValue: number | null;
  magnitudeDeficit: number | null;
  largeEventRecurrence: Record<6 | 7, LargeEventRecurrenceEstimate>;
}

/** Field after Gutenberg-Richter threshold scaling and composite scoring. */
export interface ThresholdCellField extends BaseCellField {
  threshold: 5 | 6 | 7;
  annualRateAtThreshold: number;
  backgroundAnnualRateAtThreshold: number;
  triggeredAnnualRateAtThreshold: number;
  clusteringRatio: number;
  rawCompositeScore: number;
  displayScore: number;
}

export type CellField = ThresholdCellField;
