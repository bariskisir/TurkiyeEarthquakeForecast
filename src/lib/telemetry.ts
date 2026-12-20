/**
 * @fileoverview Privacy-bounded anonymous visit counter: sends at most one
 * `app.startup` event per page load to Microsoft Application Insights with a
 * persistent random installation id. Failures are swallowed.
 */

const DEFAULT_CONNECTION_STRING =
  "InstrumentationKey=57d6037c-32f2-4e33-8afc-9bca358e1edc;IngestionEndpoint=https://northeurope-2.in.applicationinsights.azure.com/;LiveEndpoint=https://northeurope.livediagnostics.monitor.azure.com/;ApplicationId=ff3ae8d8-26c5-4100-ab92-7eb53497d2bf";

const CONNECTION_STRING =
  process.env.NEXT_PUBLIC_APPLICATIONINSIGHTS_CONNECTION_STRING ??
  process.env.NEXT_PUBLIC_APPINSIGHTS_CONNECTION_STRING ??
  DEFAULT_CONNECTION_STRING;

interface ApplicationInsightsConnection {
  instrumentationKey: string;
  ingestionUrl: string;
}

type TelemetryFetcher = typeof fetch;

const STORAGE_KEY = "telemetry-installation-id";
const APP_NAME = "TurkiyeEarthquakeForecast";
const EVENT_NAME = "app.startup";

let startupTracked = false;

/** Extracts the instrumentation key and v2/track ingestion URL from a connection string. */
export const parseConnectionString = (
  connectionString: string,
): ApplicationInsightsConnection => {
  const fields = new Map(
    connectionString
      .split(";")
      .filter(Boolean)
      .map((entry) => {
        const separator = entry.indexOf("=");
        return separator === -1
          ? ([entry, ""] as const)
          : ([entry.slice(0, separator), entry.slice(separator + 1)] as const);
      }),
  );
  const instrumentationKey = fields.get("InstrumentationKey");
  const ingestionEndpoint = fields.get("IngestionEndpoint");
  if (!instrumentationKey || !ingestionEndpoint) {
    throw new Error("Application Insights connection string is invalid.");
  }
  return {
    instrumentationKey,
    ingestionUrl: new URL("v2/track", ingestionEndpoint).toString(),
  };
};

export const APPLICATION_INSIGHTS = parseConnectionString(CONNECTION_STRING);

function getOrCreateInstallationId(): string {
  const uuidPattern =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const generate = () =>
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    if (typeof window === "undefined" || typeof window.localStorage === "undefined") {
      return globalThis.crypto?.randomUUID?.() ?? "";
    }
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && uuidPattern.test(existing)) return existing;
    const next = generate();
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage quota or privacy mode: still return a per-visit identifier.
    }
    return next;
  } catch {
    return generate();
  }
}

/** Resets the per-load guard; intended for tests only. */
export const resetTelemetryForTests = (): void => {
  startupTracked = false;
};

/**
 * Sends one anonymous `app.startup` event per page load. Honors Do Not Track and
 * skips implicit network calls under NODE_ENV=test unless a fetcher is injected.
 */
export async function trackAppStartup(options?: {
  fetcher?: TelemetryFetcher;
  version?: string;
  locale?: string;
  platform?: string;
}): Promise<void> {
  if (typeof window === "undefined" || startupTracked) return;
  startupTracked = true;
  if (process.env.NODE_ENV === "test" && !options?.fetcher) return;

  try {
    if (
      window.navigator.doNotTrack === "1" ||
      (window.navigator as unknown as { msDoNotTrack?: string }).msDoNotTrack === "1"
    ) {
      return;
    }
  } catch {
    // Ignore navigator access errors.
  }

  const fetcher: TelemetryFetcher = options?.fetcher ?? fetch;
  const version = options?.version ?? process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";
  const locale = options?.locale ?? window.navigator.language ?? "en";
  const platform =
    options?.platform ??
    (window.navigator as unknown as { userAgentData?: { platform?: string } }).userAgentData
      ?.platform ??
    window.navigator.platform ??
    "web";
  const installationId = getOrCreateInstallationId();
  if (!installationId) return;

  const body = JSON.stringify({
    name: `Microsoft.ApplicationInsights.${APPLICATION_INSIGHTS.instrumentationKey.replaceAll("-", "")}.Event`,
    time: new Date().toISOString(),
    iKey: APPLICATION_INSIGHTS.instrumentationKey,
    tags: {
      "ai.application.ver": version,
      "ai.user.id": installationId,
    },
    data: {
      baseType: "EventData",
      baseData: {
        ver: 2,
        name: EVENT_NAME,
        properties: {
          appName: APP_NAME,
          version,
          platform,
          locale,
        },
      },
    },
  });

  try {
    await fetcher(APPLICATION_INSIGHTS.ingestionUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    } as RequestInit & { keepalive?: boolean });
  } catch {
    // Network/CORS failures must never affect the dashboard.
  }
}
