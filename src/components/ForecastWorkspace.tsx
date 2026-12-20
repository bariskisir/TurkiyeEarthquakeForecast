/**
 * @fileoverview Forecast workspace layout: client-only Leaflet map card, data-health
 * summary with snapshot selector, and methodology summary card.
 */
"use client";

import dynamic from "next/dynamic";
import { formatDateTime } from "@/lib/format";
import { copy, localeSettings, type Locale } from "@/lib/i18n";
import type { ForecastPoint, ForecastResponse, RecentEarthquake, Theme } from "@/lib/types";

function loadForecastMap() {
  return import("./ForecastMap");
}

function MapLoading() {
  return <div className="map-loading" />;
}

const ForecastMap = dynamic(loadForecastMap, { ssr: false, loading: MapLoading });

interface ForecastWorkspaceProps {
  calculationDate: string;
  calculationDates: string[];
  data: ForecastResponse | null;
  forecasts: ForecastPoint[];
  loading: boolean;
  locale: Locale;
  methodUsesMagnitude: boolean;
  onCalculationDateChange: (value: string) => void;
  onOpenMethodology: () => void;
  selectedLocations: RecentEarthquake[];
  theme: Theme;
}

export default function ForecastWorkspace({
  calculationDate,
  calculationDates,
  data,
  forecasts,
  loading,
  locale,
  methodUsesMagnitude,
  onCalculationDateChange,
  onOpenMethodology,
  selectedLocations,
  theme,
}: ForecastWorkspaceProps) {
  const t = copy[locale];
  const numberLocale = localeSettings[locale].numberLocale;
  const providerStatus = data?.metadata.providerStatus;
  const localizedStatus = providerStatus ? t[providerStatus] : t.checking;
  const healthMessage =
    providerStatus === "updated"
      ? t.statusUpdated
      : providerStatus === "current"
        ? t.statusCurrent
        : providerStatus === "degraded"
          ? t.statusDegraded
          : t.healthFallback;

  return (
    <div className="workspace-layout">
      <div className="map-card">
        {loading && !data ? (
          <div className="map-loading" role="status">{t.preparingMap}</div>
        ) : (
          <ForecastMap
            forecasts={forecasts}
            locale={locale}
            theme={theme}
            selectedLocations={selectedLocations}
            showMagnitude={methodUsesMagnitude}
          />
        )}
        {loading && data && (
          <div className="map-loading-notice" role="status">
            <span className="refresh-spinner" aria-hidden="true" />
            {t.preparingMap}
          </div>
        )}
      </div>
      <aside>
        <div className="summary-card">
          <p className="eyebrow">{t.dataHealth}</p>
          <div className="health-row">
            <span>{t.dataProvider}</span>
            <strong>{localizedStatus}</strong>
          </div>
          <div className="health-row">
            <span>{t.catalogEvents}</span>
            <strong>{data?.metadata.eventCount.toLocaleString(numberLocale) ?? "—"}</strong>
          </div>
          <div className="health-row">
            <span>{t.newestObservation}</span>
            <strong>{formatDateTime(data?.metadata.newestEventAtUtc, locale, true)}</strong>
          </div>
          <div className="health-row">
            <span>{t.generated}</span>
            <strong>{formatDateTime(data?.metadata.generatedAtUtc, locale, true)}</strong>
          </div>
          <div className="health-row">
            <span>{t.calculationFrequency}</span>
            <strong>{t.dailyCalculation}</strong>
          </div>
          <div className="health-row">
            <span>{t.calculationDate}</span>
            <select
              id="calculation-date"
              className="method-select"
              aria-label={t.calculationDate}
              value={calculationDate}
              onChange={(event) => onCalculationDateChange(event.target.value)}
            >
              {calculationDates.map((option) => (
                <option key={option} value={option}>
                  {/^\d{4}-\d{2}-\d{2}$/.test(option) ? t.today : option}
                </option>
              ))}
            </select>
          </div>
          <p className="health-note">{healthMessage}</p>
        </div>
        <div className="summary-card methodology">
          <p className="eyebrow">{t.howToRead}</p>
          <p>{t.methodology}</p>
          <p>
            <strong>{t.probabilityWarning}</strong> {t.exactForecast}
          </p>
          <button type="button" className="methodology-button" onClick={onOpenMethodology}>
            {t.seeHowItWorks}
          </button>
        </div>
      </aside>
    </div>
  );
}
