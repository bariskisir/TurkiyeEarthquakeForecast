/**
 * @fileoverview Calendar and timestamp utilities for UTC+3 Türkiye days, catalogue
 * timestamps, and bundled historical snapshot keys.
 */

export const SECONDS_PER_DAY = 86_400;
export const DAYS_PER_YEAR = 365.2425;
export const SECONDS_PER_YEAR = DAYS_PER_YEAR * SECONDS_PER_DAY;
export const MILLISECONDS_PER_DAY = SECONDS_PER_DAY * 1_000;
export const TURKIYE_UTC_OFFSET_HOURS = 3;

/** First year of the continuous every-year snapshot range offered by the selector. */
export const CALCULATION_YEAR_RANGE_START = 1900;

/**
 * Merged pre-1900 snapshot year ranges whose analyses are byte-identical.
 * Every year from 0 through 1899 is covered exactly once; each range is served from
 * the bundle named after its start year.
 */
export const CALCULATION_YEAR_RANGES = [
  "0-1", "2-17", "18-23", "24-29", "30", "31-33", "34-37", "38-47", "48-53", "54-60",
  "61-69", "70-75", "76", "77-92", "93-97", "98-105", "106-115", "116-117", "118-121",
  "122-139", "140-170", "171-178", "179-241", "242", "243-330", "331-337", "338-343",
  "344-345", "346-358", "359-362", "363", "364-368", "369-407", "408-417", "418-427",
  "428-437", "438-440", "441-458", "459-460", "461", "462-464", "465-478", "479-488",
  "489-494", "495-499", "500-521", "522-528", "529", "530", "531-542", "543", "544-546",
  "547-550", "551-554", "555-557", "558-570", "571-602", "603-611", "612-678", "679",
  "680-732", "733-740", "741-742", "743-790", "791-800", "801-802", "803-815", "816-824",
  "825-847", "848-862", "863-867", "868-869", "870-893", "894-906", "907-975", "976-986",
  "987-989", "990-995", "996-1010", "1011", "1012-1031", "1032-1034", "1035-1046",
  "1047-1058", "1059-1064", "1065-1082", "1083-1088", "1089-1104", "1105-1111",
  "1112-1114", "1115-1132", "1133-1136", "1137", "1138-1151", "1152-1165", "1166-1168",
  "1169-1179", "1180-1208", "1209-1220", "1221-1227", "1228-1254", "1255-1268",
  "1269-1275", "1276-1283", "1284-1296", "1297-1308", "1309-1319", "1320-1343", "1344",
  "1345-1350", "1351-1354", "1355-1363", "1364-1374", "1375-1419", "1420-1457",
  "1458-1481", "1482-1491", "1492-1503", "1504-1505", "1506-1509", "1510-1513",
  "1514-1543", "1544", "1545-1556", "1557-1573", "1574-1578", "1579-1584", "1585-1598",
  "1599-1605", "1606-1616", "1617-1633", "1634-1646", "1647-1648", "1649-1660",
  "1661-1666", "1667-1668", "1669-1670", "1671-1672", "1673-1674", "1675-1685",
  "1686-1688", "1689-1693", "1694-1695", "1696", "1697-1705", "1706-1707", "1708-1714",
  "1715", "1716-1718", "1719", "1720-1735", "1736-1737", "1738-1754", "1755-1759",
  "1760-1763", "1764-1766", "1767", "1768-1779", "1780-1781", "1782-1783", "1784",
  "1785-1789", "1790-1809", "1810-1826", "1827", "1828-1834", "1835", "1836-1840",
  "1841", "1842-1844", "1845-1850", "1851", "1852", "1853-1855", "1856-1859", "1860",
  "1861-1863", "1864-1866", "1867-1868", "1869", "1870-1871", "1872-1873", "1874",
  "1875", "1876-1877", "1878", "1879-1881", "1882-1884", "1885-1886", "1887-1888",
  "1889-1891", "1892-1893", "1894", "1895-1896", "1897-1899",
];

const yearPattern = /^\d{1,4}$/;
const rangePattern = /^\d{1,4}-\d{1,4}$/;
const monthPattern = /^\d{4}-\d{2}$/;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;
const yearRangeSet = new Set<string>(CALCULATION_YEAR_RANGES);
const rangeStartYears = new Set(
  CALCULATION_YEAR_RANGES.map((range) => String(Number(range.split("-")[0])).padStart(4, "0")),
);

/**
 * Returns every snapshot option offered by the calculation-date selector for a Türkiye day:
 * merged pre-1900 ranges followed by each year from 1900 through the current year.
 */
export function calculationDateOptions(today: string): string[] {
  const currentYear = Number(today.slice(0, 4));
  return [
    ...CALCULATION_YEAR_RANGES,
    ...Array.from(
      { length: currentYear - CALCULATION_YEAR_RANGE_START + 1 },
      (_, index) => String(CALCULATION_YEAR_RANGE_START + index),
    ),
  ];
}

/**
 * Maps a selector option to the daily snapshot key stored on disk/B2.
 * Accepts only offered pre-1900 range labels or their start years, individual years
 * 1900..current, current-year elapsed months, and the current calendar day.
 */
export function calculationDateKey(value: string, today: string): string | null {
  if (monthPattern.test(value)) {
    const [year, month] = value.split("-").map(Number);
    const currentYear = Number(today.slice(0, 4));
    return year === currentYear && month >= 1 && month <= Number(today.slice(5, 7))
      ? `${value}-01`
      : null;
  }
  if (rangePattern.test(value)) {
    return yearRangeSet.has(value)
      ? `${String(Number(value.split("-")[0])).padStart(4, "0")}-01-01`
      : null;
  }
  if (yearPattern.test(value)) {
    const year = Number(value);
    const currentYear = Number(today.slice(0, 4));
    const normalized = String(year).padStart(4, "0");
    if (year >= CALCULATION_YEAR_RANGE_START && year <= currentYear) return `${normalized}-01-01`;
    return rangeStartYears.has(normalized) ? `${normalized}-01-01` : null;
  }
  if (dayPattern.test(value)) return value === today ? value : null;
  return null;
}

/**
 * Returns the exclusive UTC cutoff in seconds for a stored snapshot key.
 * Year/month boundaries cut at 00:00 UTC on day 1; a calendar-day key cuts at day end.
 */
export function calculationCutoffSeconds(key: string): number | null {
  const [year, month, day] = key.split("-").map(Number);
  const start = year >= 100
    ? Date.UTC(year, month - 1, day) / 1_000
    : Date.parse(`${key}T00:00:00.000Z`) / 1_000;
  return day === 1 ? start : start + SECONDS_PER_DAY;
}

/**
 * Parses Sismik Harita's `YYYY-MM-DD HH:mm:ss` (or ISO) timestamps as UTC seconds.
 */
export function parseCatalogUtc(value: string): number {
  const iso = value.includes("T") ? value : value.replace(" ", "T");
  const normalized = /(?:Z|[+-]\d\d:\d\d)$/.test(iso) ? iso : `${iso}Z`;
  return Math.floor(new Date(normalized).getTime() / 1_000);
}

/** Returns the current calendar day in Türkiye's fixed UTC+3 zone. */
export function turkiyeDay(date = new Date()): string {
  return new Date(date.getTime() + TURKIYE_UTC_OFFSET_HOURS * 3_600_000)
    .toISOString()
    .slice(0, 10);
}

/** Whole seconds remaining until the next UTC+3 midnight, at least 1. */
export function secondsUntilNextTurkiyeDay(from = new Date()): number {
  const shifted = new Date(from.getTime() + TURKIYE_UTC_OFFSET_HOURS * 3_600_000);
  const nextMidnightUtc =
    Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate() + 1) -
    TURKIYE_UTC_OFFSET_HOURS * 3_600_000;
  return Math.max(1, Math.floor((nextMidnightUtc - from.getTime()) / 1_000));
}

/** Converts Unix seconds to an ISO-8601 UTC string. */
export function secondsToIso(timestampSeconds: number): string {
  return new Date(timestampSeconds * 1_000).toISOString();
}
