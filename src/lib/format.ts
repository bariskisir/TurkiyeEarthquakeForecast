/**
 * @fileoverview Locale-aware date/time and duration formatting helpers used by the
 * dashboard cards, map popups, and recent-earthquake list.
 */
import { copy, localeSettings, type Locale } from "./i18n";
import { DAYS_PER_YEAR } from "./time";

const DAYS_PER_MONTH = 30.4369;

/** Formats an ISO timestamp in the selected locale (UTC-agnostic browser local display). */
export function formatDateTime(
  value: string | undefined,
  locale: Locale,
  withSeconds = false,
): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat(localeSettings[locale].dateLocale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
    hour12: false,
  }).format(new Date(value));
}

/** Formats an age in days as years, months, or days in the selected locale. */
export function formatDuration(days: number, locale: Locale): string {
  if (days >= 730) return `${(days / DAYS_PER_YEAR).toFixed(1)} ${copy[locale].years}`;
  if (days >= 60) return `${(days / DAYS_PER_MONTH).toFixed(1)} ${copy[locale].months}`;
  return `${days.toFixed(1)} ${copy[locale].days}`;
}
