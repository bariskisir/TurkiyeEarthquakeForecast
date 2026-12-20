/**
 * @fileoverview Base field construction: prepares the model context, builds the
 * per-cell ETAS/indicator field once, and derives threshold-scaled scored cells.
 */
import type { CatalogEarthquake, MagnitudeThreshold } from "@/lib/types";
import { DAYS_PER_YEAR, SECONDS_PER_DAY, SECONDS_PER_YEAR } from "@/lib/time";
import {
  CALIBRATION_WINDOW_YEARS,
  INDICATOR_WINDOW_YEARS,
  LONGITUDE_CELL_COUNT,
  RATE_CHANGE_RECENT_WINDOW_DAYS,
  SCORING_WEIGHTS,
  TOTAL_CELL_COUNT,
} from "./config";
import { columnToLongitude, precomputeCellAreas, rowToLatitude } from "./geometry";
import {
  computeLocalBValues,
  estimateCompletenessMagnitude,
  estimateGlobalBValue,
  expectedMaximumMagnitude,
  gutenbergRichterScaleFactor,
  prepareEvents,
} from "./catalog";
import { declusterGardnerKnopoff } from "./declustering";
import { buildBackgroundIntensity, buildTriggeredIntensity } from "./etas";
import {
  accumulateCells,
  buildHistoricalMaximumMagnitude,
  buildNeighbourhoodStatistics,
  computeCoefficientOfVariation,
  computeGRNormalisation,
  computeMagnitudeDeficit,
  computeMeanQuality,
  computeNaturalTimeProgress,
  computeRateChangeZValue,
} from "./indicators";
import {
  buildLargeEventRecurrenceField,
  emptyLargeEventRecurrenceEstimate,
} from "./recurrence";
import { computeRawCompositeScore } from "./scoring";
import type { BaseCellField, LargeEventRecurrenceEstimate, PreparedEvent, ThresholdCellField } from "./types";

export interface ForecastModelContext {
  rawPrepared: PreparedEvent[];
  eventsAboveMc: PreparedEvent[];
  backgroundEvents: PreparedEvent[];
  indicatorEvents: PreparedEvent[];
  largeEventRecurrence: Record<6 | 7, LargeEventRecurrenceEstimate[]>;
  completenessMagnitude: number;
  globalBValue: number;
  catalogueSpanDays: number;
  indicatorSpanDays: number;
  indicatorStartTimestamp: number;
}

/**
 * Prepares the calibration and indicator windows: trailing 10-year completeness and
 * b-value estimation (fallback to all events when fewer than 200 recent events),
 * Gardner-Knopoff declustering, and the trailing 5-year indicator slice.
 */
export function prepareForecastModelContext(
  catalogueEvents: readonly CatalogEarthquake[],
  currentTimestamp: number,
): ForecastModelContext {
  const rawPrepared = prepareEvents(catalogueEvents, currentTimestamp);
  const largeEventRecurrence = buildLargeEventRecurrenceField(rawPrepared, currentTimestamp);

  const calibrationStartTimestamp = currentTimestamp - CALIBRATION_WINDOW_YEARS * SECONDS_PER_YEAR;
  let calibrationPrepared = rawPrepared.filter(
    (event) => event.timestamp >= calibrationStartTimestamp,
  );
  const usesRollingCalibration = calibrationPrepared.length >= 200;
  if (!usesRollingCalibration) calibrationPrepared = rawPrepared;

  const magnitudes = new Float64Array(calibrationPrepared.length);
  for (let index = 0; index < calibrationPrepared.length; index++) {
    magnitudes[index] = calibrationPrepared[index].magnitude;
  }
  const completenessMagnitude = estimateCompletenessMagnitude(magnitudes, magnitudes.length);
  const globalBValue = estimateGlobalBValue(
    magnitudes,
    magnitudes.length,
    completenessMagnitude,
  );

  const eventsAboveMc = calibrationPrepared
    .filter((event) => event.magnitude >= completenessMagnitude - 1e-9)
    .sort((left, right) => left.timestamp - right.timestamp);
  declusterGardnerKnopoff(eventsAboveMc);
  const backgroundEvents = eventsAboveMc.filter((event) => event.isBackground);

  const indicatorStartTimestamp = currentTimestamp - INDICATOR_WINDOW_YEARS * SECONDS_PER_YEAR;
  const indicatorEvents = eventsAboveMc.filter(
    (event) => event.timestamp >= indicatorStartTimestamp,
  );
  const earliestTimestamp = eventsAboveMc[0]?.timestamp ?? currentTimestamp;
  const catalogueSpanDays = Math.max(
    1,
    (currentTimestamp -
      (usesRollingCalibration
        ? Math.max(calibrationStartTimestamp, earliestTimestamp)
        : earliestTimestamp)) /
      SECONDS_PER_DAY,
  );
  const indicatorEarliestTimestamp = indicatorEvents[0]?.timestamp ?? currentTimestamp;
  const indicatorSpanDays = Math.max(
    1,
    (currentTimestamp - Math.max(indicatorStartTimestamp, indicatorEarliestTimestamp)) /
      SECONDS_PER_DAY,
  );

  return {
    rawPrepared,
    eventsAboveMc,
    backgroundEvents,
    indicatorEvents,
    largeEventRecurrence,
    completenessMagnitude,
    globalBValue,
    catalogueSpanDays,
    indicatorSpanDays,
    indicatorStartTimestamp,
  };
}

function createEmptyCellField(cellIndex: number): BaseCellField {
  return {
    gridRow: Math.floor(cellIndex / LONGITUDE_CELL_COUNT),
    gridCol: cellIndex % LONGITUDE_CELL_COUNT,
    backgroundRatePerDay: 0,
    triggeredRatePerDay: 0,
    totalRatePerDay: 0,
    latitude: 0,
    longitude: 0,
    globalMc: 0,
    globalBValue: 0,
    localBValue: null,
    bValueAnomaly: null,
    catalogueSpanDays: 0,
    maximumMagnitude: 0,
    qualityWeightedCount: 0,
    meanQuality: 0,
    lastEventTimestamp: 0,
    lastEventMagnitude: null,
    daysSinceLastEvent: null,
    energyRatePerYear: 0,
    coefficientOfVariation: null,
    naturalTimeProgress: null,
    rateChangeZValue: null,
    magnitudeDeficit: null,
    largeEventRecurrence: {
      6: emptyLargeEventRecurrenceEstimate(),
      7: emptyLargeEventRecurrenceEstimate(),
    },
  };
}

/** Builds the immutable per-cell base field shared across methods and thresholds. */
export function buildField(
  catalogueEvents: readonly CatalogEarthquake[],
  currentTimestamp: number,
): BaseCellField[] {
  precomputeCellAreas();
  const context = prepareForecastModelContext(catalogueEvents, currentTimestamp);
  const {
    backgroundEvents,
    catalogueSpanDays,
    completenessMagnitude,
    eventsAboveMc,
    globalBValue,
    indicatorEvents,
    indicatorSpanDays,
    indicatorStartTimestamp,
    largeEventRecurrence,
    rawPrepared,
  } = context;

  const accumulators = accumulateCells(
    eventsAboveMc,
    completenessMagnitude,
    currentTimestamp,
    indicatorStartTimestamp,
  );
  const backgroundIntensity = buildBackgroundIntensity(backgroundEvents, catalogueSpanDays);
  const triggeredIntensity = buildTriggeredIntensity(
    eventsAboveMc,
    completenessMagnitude,
    globalBValue,
    currentTimestamp,
  );
  const neighbourhood = buildNeighbourhoodStatistics(accumulators, indicatorEvents);
  const historicalMaxMagnitude = buildHistoricalMaximumMagnitude(rawPrepared);
  const localBValues = computeLocalBValues(
    neighbourhood.magnitudeSum,
    neighbourhood.magnitudeCount,
    completenessMagnitude,
  );
  const indicatorSpanYears = indicatorSpanDays / DAYS_PER_YEAR;
  const grNormalisation = computeGRNormalisation(globalBValue);
  const cells: BaseCellField[] = [];

  for (let idx = 0; idx < TOTAL_CELL_COUNT; idx++) {
    const cell = createEmptyCellField(idx);

    cell.backgroundRatePerDay = backgroundIntensity[idx];
    cell.triggeredRatePerDay = triggeredIntensity[idx];
    cell.totalRatePerDay = cell.backgroundRatePerDay + cell.triggeredRatePerDay;

    if (cell.totalRatePerDay <= 0 && neighbourhood.simpleCount[idx] <= 0) continue;
    if (neighbourhood.simpleCount[idx] <= 0) continue;

    if (neighbourhood.centroidWeight[idx] > 0) {
      cell.latitude = neighbourhood.latitudeWeighted[idx] / neighbourhood.centroidWeight[idx];
      cell.longitude = neighbourhood.longitudeWeighted[idx] / neighbourhood.centroidWeight[idx];
    } else {
      cell.latitude = rowToLatitude(cell.gridRow);
      cell.longitude = columnToLongitude(cell.gridCol);
    }

    cell.globalMc = completenessMagnitude;
    cell.globalBValue = globalBValue;
    if (Number.isFinite(localBValues[idx])) {
      cell.localBValue = localBValues[idx];
      const anomaly = globalBValue - localBValues[idx];
      cell.bValueAnomaly = anomaly > 0 ? anomaly : null;
    }

    cell.catalogueSpanDays = catalogueSpanDays;
    cell.maximumMagnitude = historicalMaxMagnitude[idx];
    cell.qualityWeightedCount = neighbourhood.qualityWeightedCount[idx];
    cell.meanQuality = computeMeanQuality(
      neighbourhood.qualitySum[idx],
      neighbourhood.qualityCount[idx],
    );

    cell.lastEventTimestamp = neighbourhood.lastTimestamp[idx];
    if (neighbourhood.lastTimestamp[idx] > 0) {
      cell.lastEventMagnitude = neighbourhood.lastMagnitude[idx];
      cell.daysSinceLastEvent =
        (currentTimestamp - neighbourhood.lastTimestamp[idx]) / SECONDS_PER_DAY;
    }

    if (indicatorSpanYears > 0 && neighbourhood.sqrtEnergySum[idx] > 0) {
      cell.energyRatePerYear = neighbourhood.sqrtEnergySum[idx] / indicatorSpanYears;
    }
    cell.coefficientOfVariation = computeCoefficientOfVariation(
      neighbourhood.interEventGapSum[idx],
      neighbourhood.interEventGapSumOfSquares[idx],
      neighbourhood.interEventGapCount[idx],
    );
    if (neighbourhood.hadTargetEvent[idx]) {
      cell.naturalTimeProgress = computeNaturalTimeProgress(
        neighbourhood.naturalTimeSmallCount[idx],
        grNormalisation,
        neighbourhood.hadTargetEvent[idx] === 1,
      );
    }
    cell.rateChangeZValue = computeRateChangeZValue(
      neighbourhood.recentEventCount[idx],
      neighbourhood.fullEventCount[idx],
      RATE_CHANGE_RECENT_WINDOW_DAYS,
      indicatorSpanDays,
    );
    const expectedMaxMag = expectedMaximumMagnitude(
      neighbourhood.simpleCount[idx],
      globalBValue,
      completenessMagnitude,
    );
    cell.magnitudeDeficit = computeMagnitudeDeficit(
      expectedMaxMag,
      historicalMaxMagnitude[idx],
      completenessMagnitude,
    );
    cell.largeEventRecurrence = {
      6: largeEventRecurrence[6][idx],
      7: largeEventRecurrence[7][idx],
    };
    cells.push(cell);
  }

  return cells;
}

/** Scales each cell to a target magnitude threshold and computes its composite score. */
export function applyThreshold(
  cells: readonly BaseCellField[],
  threshold: MagnitudeThreshold,
): ThresholdCellField[] {
  return cells.map((cell) => {
    const effectiveScale = gutenbergRichterScaleFactor(
      cell.localBValue ?? cell.globalBValue,
      threshold,
      cell.globalMc,
    );
    const totalRatePerDay = cell.totalRatePerDay * effectiveScale;
    const backgroundPerDay = cell.backgroundRatePerDay * effectiveScale;
    const triggeredPerDay = cell.triggeredRatePerDay * effectiveScale;

    const thresholdCell: ThresholdCellField = {
      ...cell,
      threshold,
      annualRateAtThreshold: totalRatePerDay * DAYS_PER_YEAR,
      backgroundAnnualRateAtThreshold: backgroundPerDay * DAYS_PER_YEAR,
      triggeredAnnualRateAtThreshold: triggeredPerDay * DAYS_PER_YEAR,
      clusteringRatio:
        cell.totalRatePerDay > 0 ? cell.triggeredRatePerDay / cell.totalRatePerDay : 0,
      rawCompositeScore: 0,
      displayScore: 0,
    };
    return {
      ...thresholdCell,
      rawCompositeScore: computeRawCompositeScore(
        thresholdCell,
        SCORING_WEIGHTS[threshold],
        threshold,
      ),
    };
  });
}
