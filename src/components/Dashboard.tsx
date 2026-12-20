/**
 * @fileoverview Main dashboard composition: disclaimer banner, hero header,
 * forecast controls, map/health workspace, recent earthquakes, footer links, and
 * methodology/privacy dialogs.
 */
"use client";

import { useCallback, useState } from "react";
import { usePreferences } from "@/hooks/usePreferences";
import { useForecastData } from "@/hooks/useForecastData";
import { useDashboardSelection } from "@/hooks/useDashboardSelection";
import { copy } from "@/lib/i18n";
import DashboardControls from "./DashboardControls";
import ForecastWorkspace from "./ForecastWorkspace";
import MethodologyModal from "./MethodologyModal";
import PrivacyModal from "./PrivacyModal";
import RecentEarthquakes from "./RecentEarthquakes";

export default function Dashboard() {
  const { locale, theme, showDisclaimer, changeLocale, changeTheme, dismissDisclaimer } =
    usePreferences();
  const {
    data,
    loading,
    error,
    refreshing,
    calculationDate,
    calculationDates,
    changeCalculationDate,
  } = useForecastData();
  const {
    selection,
    dispatch,
    methodUsesMagnitude,
    selectedForecasts,
    recentEarthquakes,
    selectedLocations,
    allRecentSelected,
  } = useDashboardSelection(data);
  const [showMethodology, setShowMethodology] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const openMethodology = useCallback(() => setShowMethodology(true), []);
  const closeMethodology = useCallback(() => setShowMethodology(false), []);
  const openPrivacy = useCallback(() => setShowPrivacy(true), []);
  const closePrivacy = useCallback(() => setShowPrivacy(false), []);
  const t = copy[locale];
  const isTodaySnapshot = /^\d{4}-\d{2}-\d{2}$/.test(calculationDate);

  return (
    <main>
      {showDisclaimer && (
        <section className="disclaimer">
          <span className="disclaimer-icon" aria-hidden="true">!</span>
          <p>
            <strong>{t.disclaimerTitle}</strong> {t.disclaimer}
          </p>
          <button
            type="button"
            className="disclaimer-close"
            onClick={dismissDisclaimer}
            aria-label={t.dismissDisclaimer}
            title={t.dismissDisclaimer}
          />
        </section>
      )}
      {refreshing && (
        <div className="refresh-notice top-refresh-notice" role="status">
          <span className="refresh-spinner" />
          {t.forecastRefreshing}
        </div>
      )}
      <header className="hero">
        <div className="brand-mark" aria-hidden="true"><span /></div>
        <div>
          <p className="eyebrow">{t.monitor}</p>
          <h1>
            <span>
              {t.title} <em>{t.titleAccent}</em>
            </span>
            <small className="hero-version">v{process.env.NEXT_PUBLIC_APP_VERSION}</small>
          </h1>
          <p className="subtitle">{t.subtitle}</p>
        </div>
      </header>
      <DashboardControls
        data={data}
        dispatch={dispatch}
        locale={locale}
        methodUsesMagnitude={methodUsesMagnitude}
        onLocaleChange={changeLocale}
        onThemeChange={changeTheme}
        selection={selection}
        theme={theme}
      />
      {error && (
        <div className="error" role="alert">
          <strong>{t.loadError}</strong> {t.serviceUnavailable}
        </div>
      )}
      <section className="workspace">
        <ForecastWorkspace
          calculationDate={calculationDate}
          calculationDates={calculationDates}
          data={data}
          forecasts={selectedForecasts}
          loading={loading}
          locale={locale}
          methodUsesMagnitude={methodUsesMagnitude}
          onCalculationDateChange={changeCalculationDate}
          onOpenMethodology={openMethodology}
          selectedLocations={isTodaySnapshot ? selectedLocations : []}
          theme={theme}
        />
        {isTodaySnapshot && (
          <RecentEarthquakes
            allSelected={allRecentSelected}
            dispatch={dispatch}
            earthquakes={recentEarthquakes}
            locale={locale}
            selection={selection}
          />
        )}
      </section>
      <footer>
        <span>{t.footerResearch}</span>
        <nav aria-label={t.footerLinks}>
          <button type="button" className="footer-link" onClick={openPrivacy}>
            {t.privacyPolicy}
          </button>
          <a
            className="footer-link"
            href="https://github.com/bariskisir/TurkiyeEarthquakeForecast"
            target="_blank"
            rel="noreferrer"
          >
            {t.source}
          </a>
        </nav>
      </footer>
      {showMethodology && <MethodologyModal locale={locale} onClose={closeMethodology} />}
      {showPrivacy && <PrivacyModal locale={locale} onClose={closePrivacy} />}
    </main>
  );
}
