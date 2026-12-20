/**
 * @fileoverview Recurrence-time models: exponential/Poisson waiting times, Brownian
 * Passage Time (BPT) conditional probabilities, and the long-term independent
 * M6+/M7+ mainshock repeat field.
 */
import { SECONDS_PER_YEAR } from "@/lib/time";
import {
  LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR,
  LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR_SIZE,
  LARGE_EVENT_RECURRENCE_CONFIG,
  LARGE_EVENT_RECURRENCE_HORIZON_YEARS,
  LARGE_EVENT_RECURRENCE_MINIMUM_EVENTS,
  TOTAL_CELL_COUNT,
} from "./config";
import { declusterGardnerKnopoff } from "./declustering";
import {
  columnToLongitude,
  haversineDistanceKm,
  indexToRowCol,
  rowToLatitude,
} from "./geometry";
import { clamp, normalCDF } from "./numeric";
import type { LargeEventRecurrenceEstimate, PreparedEvent } from "./types";

/** Poisson probability of at least one event in horizonDays at a daily rate. */
export function poissonOccurrenceProbability(dailyRate: number, horizonDays: number): number {
  return 1 - Math.exp(-dailyRate * horizonDays);
}

/** Median waiting time in years for an annual Poisson rate. */
export function poissonMedianWaitingYears(annualRate: number): number {
  if (annualRate <= 0) return 9999;
  return Math.LN2 / annualRate;
}

/** Quantile waiting time in years for an annual Poisson rate. */
export function poissonQuantileWaitingYears(annualRate: number, quantile: number): number {
  if (annualRate <= 0) return 9999;
  return -Math.log(1 - quantile) / annualRate;
}

/** BPT probability density at timeYears. */
export function bptProbabilityDensity(
  timeYears: number,
  meanRecurrenceYears: number,
  aperiodicityCV: number,
): number {
  if (timeYears <= 0 || meanRecurrenceYears <= 0 || aperiodicityCV <= 0) return 0;
  const alpha2 = aperiodicityCV * aperiodicityCV;
  const exponentNumerator = -((timeYears - meanRecurrenceYears) ** 2);
  const exponentDenominator = 2 * meanRecurrenceYears * alpha2 * timeYears;
  return (
    Math.sqrt(meanRecurrenceYears / (2 * Math.PI * alpha2 * timeYears ** 3)) *
    Math.exp(exponentNumerator / exponentDenominator)
  );
}

/** BPT (inverse-Gaussian) cumulative distribution function. */
export function bptCumulativeDistribution(
  timeYears: number,
  meanRecurrenceYears: number,
  aperiodicityCV: number,
): number {
  if (timeYears <= 0 || meanRecurrenceYears <= 0 || aperiodicityCV <= 0) return 0;
  const ratio = timeYears / meanRecurrenceYears;
  const sqrtRatio = Math.sqrt(ratio);
  const firstArgument = (sqrtRatio - 1 / sqrtRatio) / aperiodicityCV;
  const secondArgument = -(sqrtRatio + 1 / sqrtRatio) / aperiodicityCV;
  return clamp(
    normalCDF(firstArgument) +
      Math.exp(2 / (aperiodicityCV * aperiodicityCV)) * normalCDF(secondArgument),
    0,
    1,
  );
}

/** Conditional BPT probability of an event in the next horizon given elapsed time. */
export function bptConditionalOccurrenceProbability(
  elapsedYears: number,
  horizonYears: number,
  meanRecurrenceYears: number,
  aperiodicityCV: number,
): number {
  if (
    elapsedYears < 0 ||
    horizonYears <= 0 ||
    meanRecurrenceYears <= 0 ||
    aperiodicityCV <= 0
  ) {
    return 0;
  }
  const before = bptCumulativeDistribution(elapsedYears, meanRecurrenceYears, aperiodicityCV);
  const after = bptCumulativeDistribution(
    elapsedYears + horizonYears,
    meanRecurrenceYears,
    aperiodicityCV,
  );
  const survival = 1 - before;
  if (survival <= 1e-7) {
    return 1 - Math.exp(-horizonYears / (2 * meanRecurrenceYears * aperiodicityCV * aperiodicityCV));
  }
  return clamp((after - before) / survival, 0, 1);
}

export function emptyLargeEventRecurrenceEstimate(): LargeEventRecurrenceEstimate {
  return {
    probability30Years: null,
    meanIntervalYears: null,
    aperiodicity: null,
    yearsSinceLastEvent: null,
    eventCount: 0,
    confidence: 0,
    score: 0,
  };
}

function startTimestamp(year: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  return date.getTime() / 1_000;
}

/** Collapses event sequences whose gaps are shorter than minimumGapYears, keeping the largest. */
function collapseSequences(
  events: PreparedEvent[],
  minimumGapYears: number,
): PreparedEvent[] {
  const collapsed: PreparedEvent[] = [];
  for (const event of events) {
    const previous = collapsed.at(-1);
    if (
      !previous ||
      (event.timestamp - previous.timestamp) / SECONDS_PER_YEAR >= minimumGapYears
    ) {
      collapsed.push(event);
    } else if (event.magnitude > previous.magnitude) {
      collapsed[collapsed.length - 1] = event;
    }
  }
  return collapsed;
}

function estimateRecurrence(
  events: PreparedEvent[],
  currentTimestamp: number,
): LargeEventRecurrenceEstimate {
  if (events.length < LARGE_EVENT_RECURRENCE_MINIMUM_EVENTS) {
    return emptyLargeEventRecurrenceEstimate();
  }
  const intervals: number[] = [];
  for (let index = 1; index < events.length; index++) {
    intervals.push((events[index].timestamp - events[index - 1].timestamp) / SECONDS_PER_YEAR);
  }
  if (intervals.length < 2) return emptyLargeEventRecurrenceEstimate();
  const meanIntervalYears =
    intervals.reduce((sum, value) => sum + value, 0) / intervals.length;
  if (!(meanIntervalYears > 0)) return emptyLargeEventRecurrenceEstimate();
  const variance =
    intervals.reduce((sum, value) => sum + (value - meanIntervalYears) ** 2, 0) /
    (intervals.length - 1);
  const sampleAperiodicity = Math.sqrt(Math.max(0, variance)) / meanIntervalYears;
  const aperiodicity = clamp(
    (sampleAperiodicity * intervals.length +
      LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR *
        LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR_SIZE) /
      (intervals.length + LARGE_EVENT_RECURRENCE_APERIODICITY_PRIOR_SIZE),
    0.35,
    1,
  );
  const yearsSinceLastEvent = Math.max(
    0,
    (currentTimestamp - events.at(-1)!.timestamp) / SECONDS_PER_YEAR,
  );
  const meanQuality = events.reduce((sum, event) => sum + event.quality, 0) / events.length;
  const confidence = clamp(intervals.length / 6, 0, 1) * (0.5 + 0.5 * meanQuality);
  const bptProbability = bptConditionalOccurrenceProbability(
    yearsSinceLastEvent,
    LARGE_EVENT_RECURRENCE_HORIZON_YEARS,
    meanIntervalYears,
    aperiodicity,
  );
  const poissonProbability =
    1 - Math.exp(-LARGE_EVENT_RECURRENCE_HORIZON_YEARS / meanIntervalYears);
  const probability30Years = clamp(
    confidence * bptProbability + (1 - confidence) * poissonProbability,
    0,
    1,
  );
  return {
    probability30Years,
    meanIntervalYears,
    aperiodicity,
    yearsSinceLastEvent,
    eventCount: events.length,
    confidence,
    score: probability30Years * (0.5 + 0.5 * confidence),
  };
}

/**
 * Builds the independent-main shock repeat estimate for every cell and both M6+/M7+
 * thresholds using all prepared historical events.
 */
export function buildLargeEventRecurrenceField(
  preparedEvents: PreparedEvent[],
  currentTimestamp: number,
): Record<6 | 7, LargeEventRecurrenceEstimate[]> {
  const largeEvents = preparedEvents
    .filter((event) => event.magnitude >= 6)
    .map((event) => ({ ...event, isBackground: true }))
    .sort((left, right) => left.timestamp - right.timestamp);
  declusterGardnerKnopoff(largeEvents);
  const independentEvents = largeEvents.filter((event) => event.isBackground);
  const result = {
    6: Array.from({ length: TOTAL_CELL_COUNT }, emptyLargeEventRecurrenceEstimate),
    7: Array.from({ length: TOTAL_CELL_COUNT }, emptyLargeEventRecurrenceEstimate),
  } satisfies Record<6 | 7, LargeEventRecurrenceEstimate[]>;

  for (const threshold of [6, 7] as const) {
    const config = LARGE_EVENT_RECURRENCE_CONFIG[threshold];
    const candidates = independentEvents.filter(
      (event) =>
        event.magnitude >= threshold && event.timestamp >= startTimestamp(config.startYear),
    );
    for (let index = 0; index < TOTAL_CELL_COUNT; index++) {
      const [row, column] = indexToRowCol(index);
      const latitude = rowToLatitude(row);
      const longitude = columnToLongitude(column);
      const localEvents = collapseSequences(
        candidates.filter(
          (event) =>
            haversineDistanceKm(latitude, longitude, event.latitude, event.longitude) <=
            config.radiusKm,
        ),
        config.minimumSequenceGapYears,
      );
      result[threshold][index] = estimateRecurrence(localEvents, currentTimestamp);
    }
  }
  return result;
}
