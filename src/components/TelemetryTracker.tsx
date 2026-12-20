/**
 * @fileoverview Client-only component that sends one anonymous `app.startup`
 * visit event to Application Insights per page load.
 */
"use client";

import { useEffect } from "react";
import { trackAppStartup } from "@/lib/telemetry";

export default function TelemetryTracker() {
  useEffect(() => {
    void trackAppStartup();
  }, []);
  return null;
}
