/**
 * @fileoverview Root Next.js layout: document shell, metadata, telemetry tracker,
 * Leaflet stylesheet, and global dashboard theme styles.
 */
import type { Metadata } from "next";
import "leaflet/dist/leaflet.css";
import "./globals.css";
import TelemetryTracker from "@/components/TelemetryTracker";

export const metadata: Metadata = {
  title: "Türkiye Earthquake Forecast",
  description:
    "Experimental, data-driven regional earthquake activity forecasts for Türkiye and nearby areas.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-theme="dark">
      <body>
        <TelemetryTracker />
        {children}
      </body>
    </html>
  );
}
