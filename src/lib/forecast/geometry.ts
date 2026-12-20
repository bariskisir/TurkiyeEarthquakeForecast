/**
 * @fileoverview Geospatial helpers for the 0.5-degree forecast grid: row/column
 * projection, containment, great-circle and flat-regional distances, and cell areas.
 */
import {
  CELL_DEGREES,
  DEGREES_TO_RADIANS,
  KILOMETRES_PER_DEGREE,
  LATITUDE_CELL_COUNT,
  LATITUDE_MAXIMUM,
  LATITUDE_MINIMUM,
  LONGITUDE_CELL_COUNT,
  LONGITUDE_MAXIMUM,
  LONGITUDE_MINIMUM,
} from "./config";

/** Grid row for a latitude; rows grow south to north. */
export function latitudeToRow(latitude: number): number {
  return Math.floor((latitude - LATITUDE_MINIMUM) / CELL_DEGREES);
}

/** Grid column for a longitude; columns grow west to east. */
export function longitudeToColumn(longitude: number): number {
  return Math.floor((longitude - LONGITUDE_MINIMUM) / CELL_DEGREES);
}

/** Centre latitude of a grid row. */
export function rowToLatitude(row: number): number {
  return LATITUDE_MINIMUM + (row + 0.5) * CELL_DEGREES;
}

/** Centre longitude of a grid column. */
export function columnToLongitude(column: number): number {
  return LONGITUDE_MINIMUM + (column + 0.5) * CELL_DEGREES;
}

/** Row-major index into the cell array (columns vary fastest). */
export function cellIndex(row: number, column: number): number {
  return row * LONGITUDE_CELL_COUNT + column;
}

/** Inverse of `cellIndex`: returns [row, column]. */
export function indexToRowCol(index: number): [number, number] {
  return [Math.floor(index / LONGITUDE_CELL_COUNT), index % LONGITUDE_CELL_COUNT];
}

/** True when a coordinate lies inside the half-open study rectangle. */
export function pointInRegion(latitude: number, longitude: number): boolean {
  return (
    latitude >= LATITUDE_MINIMUM &&
    latitude < LATITUDE_MAXIMUM &&
    longitude >= LONGITUDE_MINIMUM &&
    longitude < LONGITUDE_MAXIMUM
  );
}

/** True when a grid coordinate is inside bounds. */
export function cellInGrid(row: number, column: number): boolean {
  return (
    row >= 0 &&
    row < LATITUDE_CELL_COUNT &&
    column >= 0 &&
    column < LONGITUDE_CELL_COUNT
  );
}

/** Haversine great-circle distance in kilometres. */
export function haversineDistanceKm(
  latitude1: number,
  longitude1: number,
  latitude2: number,
  longitude2: number,
): number {
  const deltaLatitude = (latitude2 - latitude1) * DEGREES_TO_RADIANS;
  const deltaLongitude = (longitude2 - longitude1) * DEGREES_TO_RADIANS;
  const sineDeltaLatitude = Math.sin(deltaLatitude / 2);
  const sineDeltaLongitude = Math.sin(deltaLongitude / 2);
  const a =
    sineDeltaLatitude * sineDeltaLatitude +
    Math.cos(latitude1 * DEGREES_TO_RADIANS) *
      Math.cos(latitude2 * DEGREES_TO_RADIANS) *
      sineDeltaLongitude *
      sineDeltaLongitude;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return KILOMETRES_PER_DEGREE * (c / DEGREES_TO_RADIANS);
}

/** Flat-Earth regional distance in km using a precomputed cosine of the reference latitude. */
export function flatDistanceKm(
  deltaLatitude: number,
  deltaLongitude: number,
  cosineLatitude: number,
): number {
  const deltaXKm = deltaLongitude * KILOMETRES_PER_DEGREE * cosineLatitude;
  const deltaYKm = deltaLatitude * KILOMETRES_PER_DEGREE;
  return Math.hypot(deltaXKm, deltaYKm);
}

/** Cell area in km² at the row centre, corrected for meridian convergence. */
export function cellAreaKm2(row: number): number {
  const cosineLatitude = Math.cos(rowToLatitude(row) * DEGREES_TO_RADIANS);
  return (
    CELL_DEGREES *
    KILOMETRES_PER_DEGREE *
    CELL_DEGREES *
    KILOMETRES_PER_DEGREE *
    cosineLatitude
  );
}

let cachedCellAreas: Float64Array | null = null;

/** Lazily computed cell areas indexed by grid row. */
export function precomputeCellAreas(): Float64Array {
  if (cachedCellAreas) return cachedCellAreas;
  cachedCellAreas = new Float64Array(LATITUDE_CELL_COUNT);
  for (let row = 0; row < LATITUDE_CELL_COUNT; row++) {
    cachedCellAreas[row] = cellAreaKm2(row);
  }
  return cachedCellAreas;
}
