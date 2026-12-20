/**
 * @fileoverview Dashboard preference hook: locale, theme, disclaimer visibility,
 * localStorage persistence, and document/theme attribute synchronization.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { readStoredValue, writeStoredValue } from "@/lib/storage";
import { resolveLocale, type Locale } from "@/lib/i18n";
import type { Theme } from "@/lib/types";

const DISCLAIMER_STORAGE_KEY = "disclaimer-dismissed";

export function usePreferences() {
  const [locale, setLocale] = useState<Locale>("en");
  const [theme, setTheme] = useState<Theme>("dark");
  const [showDisclaimer, setShowDisclaimer] = useState<boolean | null>(null);

  useEffect(() => {
    const detectedLocale = resolveLocale(readStoredValue("locale"), navigator.language);
    const detectedTheme: Theme = readStoredValue("theme") === "light" ? "light" : "dark";
    setLocale(detectedLocale);
    setTheme(detectedTheme);
    setShowDisclaimer(readStoredValue(DISCLAIMER_STORAGE_KEY) !== "1");
    document.documentElement.lang = detectedLocale;
    document.documentElement.setAttribute("data-theme", detectedTheme);
  }, []);

  const changeLocale = useCallback((value: Locale) => {
    setLocale(value);
    document.documentElement.lang = value;
    writeStoredValue("locale", value);
  }, []);

  const changeTheme = useCallback((value: Theme) => {
    setTheme(value);
    document.documentElement.setAttribute("data-theme", value);
    writeStoredValue("theme", value);
  }, []);

  const dismissDisclaimer = useCallback(() => {
    setShowDisclaimer(false);
    writeStoredValue(DISCLAIMER_STORAGE_KEY, "1");
  }, []);

  return { locale, theme, showDisclaimer, changeLocale, changeTheme, dismissDisclaimer };
}
