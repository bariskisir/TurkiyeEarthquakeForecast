/**
 * @fileoverview Filesystem and B2 persistence adapter for the earthquake catalogue.
 * Reads immutable bundled shards, legacy tmp update shards, and atomic daily B2 snapshots;
 * writes new daily snapshots as one immutable object under `catalog/daily-v2/`.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { hydrateCacheDirectory, writeCachedFile } from "@/lib/storage/b2";
import {
  createCatalogAccumulator,
  finalizeCatalog,
  mergeRawEvents,
  type RawCatalogEarthquake,
} from "./domain";
import {
  createCatalogService,
  validDailyCatalogSnapshot,
  type CacheMetadata,
  type CatalogResult,
  type DailyCatalogSnapshot,
  type LoadedCatalog,
} from "./service";
import { createSismikHaritaClient } from "./sismik";

const BUNDLE_DIRECTORY = path.join(process.cwd(), "data");
const TEMPORARY_UPDATE_DIRECTORY = path.join(os.tmpdir(), "turkiye-earthquake-updates");
const TEMPORARY_DAILY_DIRECTORY = path.join(os.tmpdir(), "turkiye-earthquake-daily-v2");
const UPDATE_PREFIX = "catalog/updates";
const DAILY_PREFIX = "catalog/daily-v2";

async function readJson(filePath: string): Promise<unknown | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

async function jsonFiles(directory: string): Promise<string[]> {
  try {
    return (await fs.readdir(directory))
      .filter((name) => name.endsWith(".json"))
      .sort()
      .map((name) => path.join(directory, name));
  } catch {
    return [];
  }
}

/** Hydrates and merges bundled shards, legacy tmp updates, and atomic B2 daily snapshots. */
async function loadCatalog(): Promise<LoadedCatalog> {
  await Promise.all([
    hydrateCacheDirectory(TEMPORARY_UPDATE_DIRECTORY, UPDATE_PREFIX).catch(() => undefined),
    hydrateCacheDirectory(TEMPORARY_DAILY_DIRECTORY, DAILY_PREFIX).catch(() => undefined),
  ]);

  const bundleFiles = await jsonFiles(BUNDLE_DIRECTORY);
  if (!bundleFiles.length) throw new Error("No bundled Sismik Harita JSON files were found.");

  const updateFiles = await jsonFiles(TEMPORARY_UPDATE_DIRECTORY);
  const dailyFiles = await jsonFiles(TEMPORARY_DAILY_DIRECTORY);
  const updatePaths = new Set(updateFiles);
  const accumulator = createCatalogAccumulator();

  for (const file of [...bundleFiles, ...updateFiles]) {
    const shard = await readJson(file);
    if (Array.isArray(shard)) mergeRawEvents(accumulator, shard, updatePaths.has(file));
  }

  const snapshots: DailyCatalogSnapshot[] = [];
  for (const file of dailyFiles) {
    const snapshot = await readJson(file);
    if (validDailyCatalogSnapshot(snapshot)) snapshots.push(snapshot);
  }
  snapshots.sort(
    (left, right) => Date.parse(left.metadata.dataUpdatedAtUtc) - Date.parse(right.metadata.dataUpdatedAtUtc),
  );
  for (const snapshot of snapshots) mergeRawEvents(accumulator, snapshot.events, true);

  const data = finalizeCatalog(accumulator);
  if (!data.events.length) throw new Error("The bundled Sismik Harita catalog did not contain valid events.");
  return { accumulator, data, metadata: snapshots.at(-1)?.metadata ?? null };
}

/**
 * Persists one immutable atomic daily snapshot locally and (when configured) to B2.
 * In production deployments a remote upload is mandatory so no instance marks a day
 * complete without the corresponding durable events.
 */
async function persistDailySnapshot(
  events: RawCatalogEarthquake[],
  metadata: CacheMetadata,
): Promise<void> {
  const name = `sismik-daily-v2-${metadata.checkedDayTrt}-${randomUUID()}.json`;
  const localPath = path.join(TEMPORARY_DAILY_DIRECTORY, name);
  const storedRemotely = await writeCachedFile(
    localPath,
    `${DAILY_PREFIX}/${name}`,
    JSON.stringify({ metadata, events } satisfies DailyCatalogSnapshot),
  );
  if (process.env.VERCEL && !storedRemotely) {
    await fs.unlink(localPath).catch(() => undefined);
    throw new Error("The atomic catalogue snapshot could not be persisted to B2.");
  }
}

const provider = createSismikHaritaClient({ apiKey: process.env.SISMIC_HARITA_API_KEY });
const service = createCatalogService({
  loadCatalog,
  fetchLatestEvents: provider.fetchLatestEvents,
  persistDailySnapshot,
});

export type { CacheMetadata, CatalogResult } from "./service";

/** Returns the merged daily catalogue, refreshing it from Sismik Harita once per Türkiye day. */
export async function getCatalog(options?: { allowStale?: boolean }): Promise<CatalogResult> {
  return service.getCatalog(options);
}
