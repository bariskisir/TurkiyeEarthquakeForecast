/**
 * @fileoverview Client-only Leaflet map rendered through direct Leaflet APIs:
 * theme-aware CARTO tiles, persistent view, forecast and recent-earthquake
 * markers, DOM-built popups, and fly/fit behavior for map-selected events.
 */
"use client";

import L from "leaflet";
import { useEffect, useRef, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { copy, localeSettings, type Locale } from "@/lib/i18n";
import { readStoredJson, writeStoredJson } from "@/lib/storage";
import type { ForecastPoint, RecentEarthquake, Theme } from "@/lib/types";

const TURKIYE_BOUNDS: [[number, number], [number, number]] = [[34, 24], [43, 46]];
const MAP_VIEW_KEY = "map-view";
const CARTO_API_KEY = "cb1_2a37_1_fb5b15a9e0d35ff717f00a83";
const TILE_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>';

interface MapView {
  lat: number;
  lng: number;
  zoom: number;
}

function validMapView(value: unknown): value is MapView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const view = value as Partial<MapView>;
  return Number.isFinite(view.lat) && Number.isFinite(view.lng) && Number.isFinite(view.zoom);
}

function forecastColor(score: number): string {
  if (score >= 92) return "#ff4d6d";
  if (score >= 80) return "#ff8c42";
  if (score >= 65) return "#ffd166";
  return "#4cc9a7";
}

function earthquakeColor(magnitude: number): string {
  if (magnitude >= 7) return "#ff4d6d";
  if (magnitude >= 6) return "#ff8c42";
  if (magnitude >= 5) return "#ffd166";
  if (magnitude >= 4) return "#4cc9a7";
  return "#4a9eff";
}

/** Appends one definition-list row built with safe text nodes. */
function appendRow(list: HTMLElement, term: string, value: string): void {
  const row = document.createElement("div");
  const dt = document.createElement("dt");
  const dd = document.createElement("dd");
  dt.textContent = term;
  dd.textContent = value;
  row.append(dt, dd);
  list.append(row);
}

function buildForecastPopup(
  item: ForecastPoint,
  showMagnitude: boolean,
  labels: (typeof copy)[Locale],
): HTMLElement {
  const popup = document.createElement("div");
  popup.className = "popup";

  const rank = document.createElement("div");
  rank.className = "popup-rank";
  rank.textContent = `${labels.forecastRegion} #${item.rank}`;
  const heading = document.createElement("strong");
  heading.textContent = `${showMagnitude ? `M${item.threshold}+ ` : ""}${labels.regionalSignal}`;
  const score = document.createElement("div");
  score.className = "popup-score";
  score.append(document.createTextNode(`${item.relativeScore.toFixed(1)} `));
  const scoreUnit = document.createElement("span");
  scoreUnit.textContent = labels.relativeScore;
  score.append(scoreUnit);
  popup.append(rank, heading, score);

  const firstList = document.createElement("dl");
  appendRow(firstList, labels.annualRate, `${item.indicators.totalRateAnnual.toFixed(4)} / ${labels.yearUnit}`);
  appendRow(firstList, labels.clustering, `${(item.indicators.clusteringRatio * 100).toFixed(2)}%`);
  appendRow(firstList, labels.bValue, item.indicators.bValue.toFixed(2));
  if (item.indicators.recurrenceProbability30Years !== null) {
    appendRow(
      firstList,
      labels.recurrence30Year,
      `${(item.indicators.recurrenceProbability30Years * 100).toFixed(1)}%`,
    );
  }
  popup.append(firstList);

  const secondList = document.createElement("dl");
  appendRow(secondList, labels.center, `${item.latitude.toFixed(2)}, ${item.longitude.toFixed(2)}`);
  appendRow(secondList, labels.radius, `~${item.radiusKm} km`);
  appendRow(secondList, labels.triggeredRate, item.indicators.triggeredRateAnnual.toFixed(4));
  appendRow(secondList, labels.backgroundRate, item.indicators.backgroundRateAnnual.toFixed(4));
  appendRow(secondList, labels.completeness, item.indicators.completenessMagnitude.toFixed(2));
  appendRow(secondList, labels.nearby, item.indicators.nearbyEventCount.toFixed(2));
  if (item.indicators.meanRecurrenceYears !== null) {
    appendRow(
      secondList,
      labels.meanRecurrence,
      `~${item.indicators.meanRecurrenceYears.toFixed(1)} ${labels.yearUnit}`,
    );
  }
  if (item.indicators.yearsSinceLastLargeEvent !== null) {
    appendRow(
      secondList,
      labels.yearsSinceLargeEvent,
      `${item.indicators.yearsSinceLastLargeEvent.toFixed(1)} ${labels.yearUnit}`,
    );
  }
  if (item.indicators.historicalLargeEventCount > 0) {
    appendRow(
      secondList,
      labels.historicalLargeEvents,
      String(item.indicators.historicalLargeEventCount),
    );
  }
  if (item.indicators.recurrenceProbability30Years !== null) {
    appendRow(
      secondList,
      labels.recurrenceConfidence,
      `${(item.indicators.recurrenceConfidence * 100).toFixed(0)}%`,
    );
  }
  popup.append(secondList);

  if (item.indicators.recurrenceProbability30Years !== null) {
    const note = document.createElement("p");
    note.textContent = labels.recurrenceEstimateDisclaimer;
    popup.append(note);
  }
  const disclaimer = document.createElement("p");
  disclaimer.textContent = labels.scoreDisclaimer;
  popup.append(disclaimer);
  return popup;
}

function buildRecentPopup(
  event: RecentEarthquake,
  locale: Locale,
  labels: (typeof copy)[Locale],
): HTMLElement {
  const year = new Date(event.occurredAtUtc).getFullYear();
  const markerColor = earthquakeColor(event.magnitude);
  const popup = document.createElement("div");
  popup.className = "popup recent-popup";

  const rank = document.createElement("div");
  rank.className = "popup-rank";
  rank.textContent = `${year} ${labels.earthquake}`;
  const heading = document.createElement("strong");
  heading.textContent = event.location;
  const score = document.createElement("div");
  score.className = "popup-score";
  score.style.color = markerColor;
  score.append(document.createTextNode(`M${event.magnitude.toFixed(1)} `));
  const scoreUnit = document.createElement("span");
  scoreUnit.textContent = labels.magnitude;
  score.append(scoreUnit);
  popup.append(rank, heading, score);

  const list = document.createElement("dl");
  appendRow(list, labels.occurredAt, formatDateTime(event.occurredAtUtc, locale));
  appendRow(list, labels.depth, event.depthKm === null ? "—" : `${event.depthKm.toFixed(1)} km`);
  appendRow(
    list,
    labels.eventSource,
    event.source.toLocaleUpperCase(localeSettings[locale].numberLocale),
  );
  appendRow(
    list,
    labels.coordinates,
    `${event.latitude.toFixed(4)}, ${event.longitude.toFixed(4)}`,
  );
  popup.append(list);
  return popup;
}

export default function ForecastMap({
  forecasts,
  locale,
  theme,
  selectedLocations = [],
  showMagnitude = true,
}: {
  forecasts: ForecastPoint[];
  locale: Locale;
  theme: Theme;
  selectedLocations?: RecentEarthquake[];
  showMagnitude?: boolean;
}) {
  const labels = copy[locale];
  const containerRef = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const forecastLayerRef = useRef<L.LayerGroup | null>(null);
  const recentLayerRef = useRef<L.LayerGroup | null>(null);
  const previousSelectedIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const instance = L.map(container, {
      minZoom: 4,
      maxZoom: 11,
      zoomSnap: 0.5,
      zoomDelta: 0.5,
      zoomControl: false,
    });
    L.control.zoom({ position: "bottomright" }).addTo(instance);

    const saved = readStoredJson(MAP_VIEW_KEY, validMapView);
    if (saved) {
      instance.setView([saved.lat, saved.lng], saved.zoom, { animate: false });
    } else {
      instance.fitBounds(TURKIYE_BOUNDS, { padding: [24, 24], animate: false });
      instance.setZoom(instance.getZoom() + 0.5, { animate: false });
      const center = instance.getCenter();
      instance.setView(
        [center.lat, center.lng - (TURKIYE_BOUNDS[1][1] - TURKIYE_BOUNDS[0][1]) * 0.1],
        instance.getZoom(),
        { animate: false },
      );
    }

    const save = () => {
      const center = instance.getCenter();
      writeStoredJson(MAP_VIEW_KEY, { lat: center.lat, lng: center.lng, zoom: instance.getZoom() });
    };
    instance.on("moveend", save);

    forecastLayerRef.current = L.layerGroup().addTo(instance);
    recentLayerRef.current = L.layerGroup().addTo(instance);
    setMap(instance);

    return () => {
      instance.off("moveend", save);
      instance.remove();
      forecastLayerRef.current = null;
      recentLayerRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!map) return;
    tileLayerRef.current?.remove();
    const layer = L.tileLayer(
      `https://{s}.basemaps.cartocdn.com/${theme === "dark" ? "dark_all" : "light_all"}/{z}/{x}/{y}{r}.png?api_key=${CARTO_API_KEY}&key=${CARTO_API_KEY}`,
      { attribution: TILE_ATTRIBUTION },
    ).addTo(map);
    tileLayerRef.current = layer;
    return () => {
      layer.remove();
      if (tileLayerRef.current === layer) tileLayerRef.current = null;
    };
  }, [map, theme]);

  useEffect(() => {
    const layer = forecastLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    for (const item of forecasts) {
      const markerColor = forecastColor(item.relativeScore);
      const marker = L.circleMarker([item.latitude, item.longitude], {
        radius: Math.max(6, 15 - item.rank * 0.055),
        color: markerColor,
        fillColor: markerColor,
        fillOpacity: 0.68,
        weight: 1.5,
      });
      marker.bindTooltip(item.relativeScore.toFixed(0), {
        permanent: true,
        direction: "center",
        className: "forecast-year-label",
        opacity: 1,
      });
      marker.bindPopup(buildForecastPopup(item, showMagnitude, labels), { minWidth: 260 });
      marker.addTo(layer);
    }
  }, [forecasts, labels, locale, map, showMagnitude]);

  useEffect(() => {
    const layer = recentLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    for (const event of selectedLocations) {
      const markerColor = earthquakeColor(event.magnitude);
      const year = new Date(event.occurredAtUtc).getFullYear();
      const marker = L.circleMarker([event.latitude, event.longitude], {
        radius: Math.max(11, Math.min(17, 10 + event.magnitude)),
        color: markerColor,
        fillColor: markerColor,
        fillOpacity: 0.76,
        weight: 2,
      });
      marker.bindTooltip(String(year), {
        permanent: true,
        direction: "center",
        className: "recent-marker-label",
        opacity: 1,
      });
      marker.bindPopup(buildRecentPopup(event, locale, labels), { minWidth: 260 });
      marker.addTo(layer);
    }
  }, [labels, locale, map, selectedLocations]);

  useEffect(() => {
    if (!map) return;
    const previousIds = previousSelectedIdsRef.current;
    const added = selectedLocations.filter((event) => !previousIds.has(event.id));
    previousSelectedIdsRef.current = new Set(selectedLocations.map((event) => event.id));
    if (added.length === 1) {
      map.flyTo([added[0].latitude, added[0].longitude], Math.max(map.getZoom(), 8), {
        duration: 0.8,
      });
    } else if (added.length > 1) {
      map.fitBounds(
        selectedLocations.map((event) => [event.latitude, event.longitude] as [number, number]),
        { padding: [40, 40], maxZoom: 8 },
      );
    }
  }, [map, selectedLocations]);

  return (
    <div className="map-shell" role="region" aria-label={labels.mapRegion}>
      <div ref={containerRef} className="map" />
    </div>
  );
}
