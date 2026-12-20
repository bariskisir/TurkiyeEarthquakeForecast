/**
 * @fileoverview Completes the bundled data directory: appends missing Sismik Harita
 * events (magnitude > 0) to the yearly JSON shards after the newest stored event,
 * then generates any missing yearly and current-year monthly forecast snapshots
 * under data/snapshots. Run with `npm run data:update`.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  createCatalogAccumulator,
  eventKey,
  finalizeCatalog,
  mergeRawEvents,
  normalizeEvent,
  parseRawCatalogEarthquake,
} from "../src/lib/catalog/domain.ts";
import { createSismikHaritaClient } from "../src/lib/catalog/sismik.ts";
import { calculateForecastMatrix } from "../src/lib/forecast/index.ts";
import {
  FORECAST_FILE_PREFIX,
  FORECAST_MODEL,
  validForecastBundle,
} from "../src/lib/forecast-bundle.ts";
import {
  calculationCutoffSeconds,
  calculationDateKey,
  calculationDateOptions,
  parseCatalogUtc,
  secondsToIso,
  turkiyeDay,
} from "../src/lib/time.ts";
import {
  FORECAST_METHODS,
  MAGNITUDE_THRESHOLDS,
  RECENT_THRESHOLDS,
  SIGNAL_COUNTS,
} from "../src/lib/types.ts";

const DATA_DIRECTORY = path.join(process.cwd(), "data");
const SNAPSHOT_DIRECTORY = path.join(DATA_DIRECTORY, "snapshots");

function pad2(value) {
  return String(value).padStart(2, "0");
}

function shardYear(fileName) {
  if (fileName === "0-1999.json") return 1999;
  const match = /^(\d{4})\.json$/.exec(fileName);
  return match ? Number(match[1]) : null;
}

function shardFileName(year) {
  return year < 2000 ? "0-1999.json" : `${year}.json`;
}

function readShard(fileName) {
  const filePath = path.join(DATA_DIRECTORY, fileName);
  if (!existsSync(filePath)) return { events: [], eol: "\n" };
  const text = readFileSync(filePath, "utf8");
  const events = JSON.parse(text);
  if (!Array.isArray(events)) throw new Error(`${fileName} is not a JSON array.`);
  return { events, eol: text.includes("\r\n") ? "\r\n" : "\n" };
}

/** Writes one shard as a compact JSON array with one event per line. */
function writeShard(fileName, events, eol) {
  const body = events.map((event) => JSON.stringify(event)).join(`,${eol}`);
  writeFileSync(path.join(DATA_DIRECTORY, fileName), `[${body}]`, "utf8");
}

function normalizeRaw(value) {
  const raw = parseRawCatalogEarthquake(value);
  return raw ? normalizeEvent(raw) : null;
}

/** Finds the newest stored event across the yearly JSON shards. */
function findNewestStoredEvent() {
  const shardFiles = readdirSync(DATA_DIRECTORY)
    .filter((name) => name.endsWith(".json") && shardYear(name) !== null)
    .sort((left, right) => shardYear(right) - shardYear(left));
  let newest = null;
  let newestTimestamp = -Infinity;
  for (const fileName of shardFiles) {
    const { events } = readShard(fileName);
    for (const event of events) {
      const normalized = normalizeRaw(event);
      if (!normalized) continue;
      const timestamp = parseCatalogUtc(normalized.occurredAt);
      if (Number.isFinite(timestamp) && timestamp > newestTimestamp) {
        newestTimestamp = timestamp;
        newest = normalized;
      }
    }
    if (newest) break;
  }
  if (!newest) throw new Error("No valid events were found in data/*.json.");
  return { normalized: newest, timestamp: newestTimestamp };
}

/** Appends filtered new events to their yearly shards, deduplicating by event identity. */
function appendEventsToShards(rawEvents, lastTimestamp) {
  const targets = new Map();
  let skipped = 0;
  let added = 0;

  function targetFor(year) {
    const fileName = shardFileName(year);
    if (!targets.has(fileName)) {
      const shard = readShard(fileName);
      const keys = new Set();
      for (const event of shard.events) {
        const normalized = normalizeRaw(event);
        if (normalized) keys.add(eventKey(normalized));
      }
      targets.set(fileName, { fileName, ...shard, keys, changed: false });
    }
    return targets.get(fileName);
  }

  for (const raw of rawEvents) {
    const normalized = normalizeRaw(raw);
    if (!normalized || normalized.magnitude <= 0) {
      skipped += 1;
      continue;
    }
    const timestamp = parseCatalogUtc(normalized.occurredAt);
    if (!Number.isFinite(timestamp) || timestamp < lastTimestamp) {
      skipped += 1;
      continue;
    }
    const year = Number(normalized.occurredAt.slice(0, 4));
    const target = targetFor(year);
    const key = eventKey(normalized);
    if (target.keys.has(key)) {
      skipped += 1;
      continue;
    }
    target.keys.add(key);
    target.events.push(raw);
    target.changed = true;
    added += 1;
  }

  const writtenFiles = [];
  for (const target of targets.values()) {
    if (!target.changed) continue;
    target.events.sort(
      (left, right) => parseCatalogUtc(left.occurred_at) - parseCatalogUtc(right.occurred_at),
    );
    writeShard(target.fileName, target.events, target.eol);
    writtenFiles.push({ fileName: target.fileName, count: target.events.length });
  }
  return { added, skipped, writtenFiles };
}

/** Builds the merged normalized catalogue from all yearly shards. */
function loadMergedCatalog() {
  const shardFiles = readdirSync(DATA_DIRECTORY)
    .filter((name) => name.endsWith(".json") && shardYear(name) !== null)
    .sort();
  const accumulator = createCatalogAccumulator();
  for (const fileName of shardFiles) {
    const shard = JSON.parse(readFileSync(path.join(DATA_DIRECTORY, fileName), "utf8"));
    if (Array.isArray(shard)) mergeRawEvents(accumulator, shard, false);
  }
  return finalizeCatalog(accumulator);
}

/** Returns every snapshot key required by the selector for the current day. */
function expectedSnapshotKeys(today, existingFileNames) {
  const keys = new Set();
  for (const option of calculationDateOptions(today)) {
    const key = calculationDateKey(option, today);
    if (key) keys.add(key);
  }
  const currentYear = Number(today.slice(0, 4));
  const currentMonth = Number(today.slice(5, 7));
  for (let month = 1; month <= currentMonth; month += 1) {
    keys.add(`${currentYear}-${pad2(month)}-01`);
  }
  const prefix = `${FORECAST_FILE_PREFIX}-`;
  for (const name of existingFileNames) {
    if (!name.startsWith(prefix) || !name.endsWith(".json")) continue;
    const match = /^(\d{4})-(\d{2})-01$/.exec(name.slice(prefix.length, -5));
    if (!match || Number(match[2]) < 2) continue;
    const year = Number(match[1]);
    if (year >= currentYear) continue;
    for (let month = 1; month <= 12; month += 1) {
      keys.add(`${match[1]}-${pad2(month)}-01`);
    }
  }
  return [...keys].sort((left, right) => calculationCutoffSeconds(left) - calculationCutoffSeconds(right));
}

/** Calculates and persists one forecast bundle for the requested snapshot key. */
function generateSnapshot(key, catalog, catalogMetadata) {
  const cutoffSeconds = calculationCutoffSeconds(key);
  const events =
    cutoffSeconds === null
      ? catalog.events
      : catalog.events.filter((event) => parseCatalogUtc(event.occurredAt) < cutoffSeconds);
  const referenceTimestamp =
    cutoffSeconds === null
      ? Math.floor(Date.now() / 1_000)
      : events.length > 0
        ? parseCatalogUtc(events[0].occurredAt)
        : cutoffSeconds;
  const forecasts = calculateForecastMatrix(events, {
    referenceTimestamp,
    methods: FORECAST_METHODS,
    thresholds: MAGNITUDE_THRESHOLDS,
    counts: SIGNAL_COUNTS,
  });
  const recentEarthquakes =
    cutoffSeconds === null
      ? catalog.recentEarthquakes
      : Object.fromEntries(
          RECENT_THRESHOLDS.map((threshold) => [
            threshold,
            catalog.recentEarthquakes[threshold].filter(
              (event) => Date.parse(event.occurredAtUtc) < cutoffSeconds * 1_000,
            ),
          ]),
        );
  const newest = events[0] ?? catalog.events[0];
  const oldest = events.at(-1) ?? newest;
  const bundle = {
    model: FORECAST_MODEL,
    dayTrt: key,
    cutoffSeconds: cutoffSeconds ?? null,
    generatedAtUtc: new Date().toISOString(),
    forecasts,
    recentEarthquakes,
    catalogMetadata: {
      dataUpdatedAtUtc: catalogMetadata.dataUpdatedAtUtc,
      newestEventAtUtc: secondsToIso(parseCatalogUtc(newest.occurredAt)),
      oldestEventAtUtc: secondsToIso(parseCatalogUtc(oldest.occurredAt)),
      eventCount: events.length,
      providerStatus: catalogMetadata.providerStatus,
      providerMessage: catalogMetadata.providerMessage,
    },
  };
  if (!validForecastBundle(bundle, key)) {
    throw new Error(`Generated forecast bundle failed validation for ${key}.`);
  }
  const filePath = path.join(SNAPSHOT_DIRECTORY, `${FORECAST_FILE_PREFIX}-${key}.json`);
  writeFileSync(filePath, JSON.stringify(bundle), "utf8");
  return { filePath, eventCount: events.length, newestEventAtUtc: bundle.catalogMetadata.newestEventAtUtc };
}

async function main() {
  const started = Date.now();
  const today = turkiyeDay(new Date());
  const newestStored = findNewestStoredEvent();
  console.log(
    `Newest stored event: ${newestStored.normalized.occurredAt} UTC (${newestStored.normalized.magnitude})`,
  );

  const provider = createSismikHaritaClient({
    apiKey: process.env.SISMIC_HARITA_API_KEY,
  });
  const fetched = await provider.fetchLatestEvents(newestStored.timestamp);
  const { added, skipped, writtenFiles } = appendEventsToShards(fetched, newestStored.timestamp);
  console.log(`Fetched ${fetched.length} events; added ${added}, skipped ${skipped}.`);
  for (const file of writtenFiles) {
    console.log(`Updated data/${file.fileName} (${file.count} events).`);
  }

  const existingSnapshots = existsSync(SNAPSHOT_DIRECTORY)
    ? readdirSync(SNAPSHOT_DIRECTORY).filter((name) => name.endsWith(".json"))
    : [];
  const missingKeys = expectedSnapshotKeys(today, existingSnapshots).filter(
    (key) => !existingSnapshots.includes(`${FORECAST_FILE_PREFIX}-${key}.json`),
  );
  if (missingKeys.length === 0) {
    console.log("All required forecast snapshots already exist.");
  } else {
    console.log(`Generating ${missingKeys.length} missing snapshot(s): ${missingKeys.join(", ")}`);
    const catalogStarted = Date.now();
    const catalog = loadMergedCatalog();
    console.log(
      `Loaded ${catalog.events.length.toLocaleString("en-US")} unique events in ${((Date.now() - catalogStarted) / 1_000).toFixed(1)}s.`,
    );
    const catalogMetadata = {
      dataUpdatedAtUtc: new Date().toISOString(),
      providerStatus: added > 0 ? "updated" : "current",
      providerMessage:
        added > 0
          ? `Stored ${added.toLocaleString("en-US")} new Sismik Harita events.`
          : "Sismik Harita was checked; no new or revised events were found.",
    };
    for (const key of missingKeys) {
      const snapshotStarted = Date.now();
      const result = generateSnapshot(key, catalog, catalogMetadata);
      console.log(
        `Wrote ${path.relative(process.cwd(), result.filePath)} (${result.eventCount.toLocaleString("en-US")} events, newest ${result.newestEventAtUtc}) in ${((Date.now() - snapshotStarted) / 1_000).toFixed(1)}s.`,
      );
    }
  }
  console.log(`Done in ${((Date.now() - started) / 1_000).toFixed(1)}s.`);
}

await main();
