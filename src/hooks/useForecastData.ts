/**
 * @fileoverview Forecast data hook: validated API fetching, abortable requests,
 * authoritative server-day adoption, Türkiye-midnight refresh scheduling, and
 * 15-second polling while a new day is being prepared.
 */
"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { validForecastResponse } from "@/lib/forecast-bundle";
import {
  calculationDateOptions,
  secondsUntilNextTurkiyeDay,
  turkiyeDay,
} from "@/lib/time";
import type { ForecastResponse } from "@/lib/types";

export const FORECAST_REFRESH_POLL_MILLISECONDS = 15_000;

export function useForecastData() {
  const [data, setData] = useState<ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<"FORECAST_UNAVAILABLE" | null>(null);
  const [currentDayTrt, setCurrentDayTrt] = useState(() => turkiyeDay());
  const [calculationDate, setCalculationDate] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  const effectiveCalculationDate = calculationDate ?? currentDayTrt;
  const loadingDate = calculationDate ?? null;

  /**
   * Loads a snapshot. A null date requests the default forecast without a query so
   * the browser clock cannot cause a rejected "today"; the server replies with its
   * authoritative day, which replaces the client-computed day once ready.
   */
  const load = useCallback(async (date: string | null) => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError(null);
    try {
      const query = date ? `?date=${encodeURIComponent(date)}` : "";
      const response = await fetch(`/api/forecast${query}`, {
        cache: "no-store",
        signal: request.signal,
      });
      const body = (await response.json()) as unknown;
      if (!response.ok || !validForecastResponse(body)) {
        throw new Error("FORECAST_UNAVAILABLE");
      }
      setData(body);
      if (date === null && body.metadata.forecastStatus === "ready") {
        setCurrentDayTrt(body.metadata.forecastDayTrt);
      }
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError("FORECAST_UNAVAILABLE");
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(loadingDate);
    return () => controller.current?.abort();
  }, [loadingDate, load]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextDayTrt = turkiyeDay();
      setCurrentDayTrt(nextDayTrt);
      setCalculationDate((current) => (current === currentDayTrt ? null : current));
    }, secondsUntilNextTurkiyeDay() * 1_000 + 100);
    return () => window.clearTimeout(timer);
  }, [currentDayTrt]);

  const latest = effectiveCalculationDate === currentDayTrt;
  const refreshing = Boolean(
    data &&
      latest &&
      (data.metadata.forecastStatus === "refreshing" ||
        data.metadata.forecastDayTrt !== currentDayTrt),
  );

  useEffect(() => {
    if (!refreshing) return;
    void load(loadingDate);
    const timer = window.setInterval(
      () => void load(loadingDate),
      FORECAST_REFRESH_POLL_MILLISECONDS,
    );
    return () => window.clearInterval(timer);
  }, [loadingDate, load, refreshing]);

  /** Maps any day-format option (i.e. today) back to the default bare request. */
  const changeCalculationDate = useCallback((value: string) => {
    setCalculationDate(/^\d{4}-\d{2}-\d{2}$/.test(value) ? null : value);
  }, []);

  const calculationDates = useMemo(() => {
    const year = Number(currentDayTrt.slice(0, 4));
    const month = Number(currentDayTrt.slice(5, 7));
    const years = calculationDateOptions(currentDayTrt);
    const months = Array.from(
      { length: month },
      (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`,
    );
    return [...years, ...months, currentDayTrt];
  }, [currentDayTrt]);

  return {
    data,
    loading,
    error,
    refreshing,
    reload: load,
    calculationDate: effectiveCalculationDate,
    calculationDates,
    changeCalculationDate,
  };
}
