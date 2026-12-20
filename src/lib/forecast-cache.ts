/**
 * @fileoverview Forecast bundle storage: immutable bundled snapshots, local temp
 * files, B2 candidates, freshness selection by catalogue coverage, locking, and
 * stale fallback lookup.
 */
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureCachedFile, listCacheKeys, writeCachedFile } from "@/lib/storage/b2";
import {
  FORECAST_CACHE_PREFIX,
  FORECAST_FILE_PREFIX,
  validForecastBundle,
  type ForecastBundle,
} from "./forecast-bundle";

export interface StoredBundle {
  bundle: ForecastBundle;
  cache: "tmp" | "bundle";
}

export interface ForecastBundleStore {
  read: (dayTrt: string) => Promise<StoredBundle | null>;
  findLatest: (beforeDayTrt: string) => Promise<StoredBundle | null>;
  runExclusive: (dayTrt: string, task: () => Promise<ForecastBundle>) => Promise<ForecastBundle>;
  write: (bundle: ForecastBundle) => Promise<ForecastBundle>;
}

export interface ForecastBundleStoreOptions {
  temporaryDirectory?: string;
  bundledDirectory?: string;
  staleLockMilliseconds?: number;
  waitMilliseconds?: number;
  pollMilliseconds?: number;
  sleep?: (milliseconds: number) => Promise<void>;
  ensureFile?: typeof ensureCachedFile;
  listKeys?: typeof listCacheKeys;
  writeFile?: typeof writeCachedFile;
}

/**
 * Creates the forecast bundle store used by the forecast service. Immutable bundled
 * snapshots under data/snapshots are preferred; fallback candidates come from tmp and
 * versioned B2 objects.
 */
export function createForecastBundleStore(
  options: ForecastBundleStoreOptions = {},
): ForecastBundleStore {
  const temporaryDirectory = options.temporaryDirectory ?? os.tmpdir();
  const bundledDirectory = options.bundledDirectory ?? path.join(process.cwd(), "data", "snapshots");
  const staleLockMilliseconds = options.staleLockMilliseconds ?? 5 * 60 * 1_000;
  const waitMilliseconds = options.waitMilliseconds ?? 4 * 60 * 1_000;
  const pollMilliseconds = options.pollMilliseconds ?? 500;
  const sleep =
    options.sleep ??
    ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const ensureFile = options.ensureFile ?? ensureCachedFile;
  const listKeys = options.listKeys ?? listCacheKeys;
  const writeFile = options.writeFile ?? writeCachedFile;

  const filePath = (dayTrt: string) =>
    path.join(temporaryDirectory, `${FORECAST_FILE_PREFIX}-${dayTrt}.json`);
  const lockPath = (dayTrt: string) => `${filePath(dayTrt)}.lock`;
  const remoteKey = (name: string) => `${FORECAST_CACHE_PREFIX}/${name}`;

  /** Orders candidates by coverage then deterministic timestamps; positive means left is fresher. */
  function compareFreshness(left: ForecastBundle, right: ForecastBundle): number {
    return (
      left.catalogMetadata.eventCount - right.catalogMetadata.eventCount ||
      Date.parse(left.catalogMetadata.newestEventAtUtc) -
        Date.parse(right.catalogMetadata.newestEventAtUtc) ||
      Date.parse(left.catalogMetadata.dataUpdatedAtUtc) -
        Date.parse(right.catalogMetadata.dataUpdatedAtUtc) ||
      Date.parse(left.generatedAtUtc) - Date.parse(right.generatedAtUtc)
    );
  }

  async function readPath(
    localPath: string,
    expectedDayTrt?: string,
  ): Promise<ForecastBundle | null> {
    try {
      const parsed = JSON.parse(await fs.readFile(localPath, "utf8")) as unknown;
      return validForecastBundle(parsed, expectedDayTrt) ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Reads the freshest valid bundle for one day. Bundled snapshots short-circuit remote
   * listing; otherwise same-day B2 candidates are downloaded in batches of four.
   */
  async function read(dayTrt: string): Promise<StoredBundle | null> {
    const namePrefix = `${FORECAST_FILE_PREFIX}-${dayTrt}`;
    const matchesName = (name: string) => name.startsWith(namePrefix) && name.endsWith(".json");
    const candidates: StoredBundle[] = [];

    for (const name of (await fs.readdir(/*turbopackIgnore: true*/ bundledDirectory).catch(() => [])).filter(matchesName)) {
      const bundle = await readPath(path.join(/*turbopackIgnore: true*/ bundledDirectory, name), dayTrt);
      if (bundle) candidates.push({ bundle, cache: "bundle" });
    }
    const bundledMatched = candidates.length > 0;

    for (const name of (await fs.readdir(/*turbopackIgnore: true*/ temporaryDirectory).catch(() => [])).filter(matchesName)) {
      const bundle = await readPath(path.join(/*turbopackIgnore: true*/ temporaryDirectory, name), dayTrt);
      if (bundle) candidates.push({ bundle, cache: "tmp" });
    }

    if (!bundledMatched) {
      const names = [
        ...new Set(
          (await listKeys(FORECAST_CACHE_PREFIX, namePrefix).catch(() => []))
            .map((key) => path.basename(key))
            .filter(matchesName),
        ),
      ];
      for (let index = 0; index < names.length; index += 4) {
        await Promise.all(
          names.slice(index, index + 4).map(async (name) => {
            const localPath = path.join(/*turbopackIgnore: true*/ temporaryDirectory, name);
            await ensureFile(localPath, remoteKey(name));
            const bundle = await readPath(localPath, dayTrt);
            if (bundle) candidates.push({ bundle, cache: "tmp" });
          }),
        );
      }
    }

    return candidates.sort((left, right) => compareFreshness(right.bundle, left.bundle))[0] ?? null;
  }

  /**
   * Finds the newest unfiltered daily bundle (no cutoff) strictly before `beforeDayTrt`
   * across bundled, local tmp, and B2 sources. Stops after all candidates of the first
   * usable day have been compared.
   */
  async function findLatest(beforeDayTrt: string): Promise<StoredBundle | null> {
    try {
      const prefix = `${FORECAST_FILE_PREFIX}-`;
      const matchesName = (name: string) => name.startsWith(prefix) && name.endsWith(".json");
      const sources = [
        ...(await fs.readdir(/*turbopackIgnore: true*/ bundledDirectory).catch(() => []))
          .filter(matchesName)
          .map((name) => ({
            name,
            localPath: path.join(/*turbopackIgnore: true*/ bundledDirectory, name),
            cache: "bundle" as const,
            remote: false,
          })),
        ...(await fs.readdir(/*turbopackIgnore: true*/ temporaryDirectory).catch(() => []))
          .filter(matchesName)
          .map((name) => ({
            name,
            localPath: path.join(/*turbopackIgnore: true*/ temporaryDirectory, name),
            cache: "tmp" as const,
            remote: false,
          })),
        ...(await listKeys(FORECAST_CACHE_PREFIX).catch(() => []))
          .map((key) => path.basename(key))
          .filter(matchesName)
          .map((name) => ({
            name,
            localPath: path.join(/*turbopackIgnore: true*/ temporaryDirectory, name),
            cache: "tmp" as const,
            remote: true,
          })),
      ];
      const candidates: StoredBundle[] = [];
      for (const name of [...new Set(sources.map((entry) => entry.name))].sort().reverse()) {
        const sourceDay = name.slice(prefix.length, prefix.length + 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(sourceDay)) {
          if (sourceDay >= beforeDayTrt) continue;
          if (candidates.length > 0 && sourceDay < candidates[0].bundle.dayTrt) break;
        }
        const entry = sources.find((candidate) => candidate.name === name);
        if (!entry) continue;
        if (entry.remote) await ensureFile(entry.localPath, remoteKey(entry.name));
        const bundle = await readPath(entry.localPath);
        if (
          bundle &&
          bundle.dayTrt < beforeDayTrt &&
          (bundle.cutoffSeconds ?? null) === null
        ) {
          candidates.push({ bundle, cache: entry.cache });
        }
      }
      return (
        candidates.sort(
          (left, right) =>
            right.bundle.dayTrt.localeCompare(left.bundle.dayTrt) ||
            compareFreshness(right.bundle, left.bundle),
        )[0] ?? null
      );
    } catch {
      return null;
    }
  }

  /** Waits for another local process holding a day lock to publish its bundle. */
  async function waitFor(dayTrt: string): Promise<ForecastBundle | null> {
    const started = Date.now();
    while (Date.now() - started < waitMilliseconds) {
      const stored = await read(dayTrt);
      if (stored) return stored.bundle;
      try {
        const lock = await fs.stat(lockPath(dayTrt));
        if (Date.now() - lock.mtimeMs > staleLockMilliseconds) {
          await fs.unlink(lockPath(dayTrt)).catch(() => undefined);
          return null;
        }
      } catch {
        return null;
      }
      await sleep(pollMilliseconds);
    }
    throw new Error("The daily forecast is still being generated. Please retry shortly.");
  }

  /** Coalesces concurrent work for one day through an exclusive local lock file. */
  async function runExclusive(
    dayTrt: string,
    task: () => Promise<ForecastBundle>,
  ): Promise<ForecastBundle> {
    let lockHandle: Awaited<ReturnType<typeof fs.open>> | null = null;
    try {
      try {
        lockHandle = await fs.open(lockPath(dayTrt), "wx");
        await lockHandle.writeFile(
          JSON.stringify({ pid: process.pid, createdAtUtc: new Date().toISOString() }),
        );
      } catch (error) {
        const code =
          error instanceof Error && "code" in error
            ? (error as NodeJS.ErrnoException).code
            : undefined;
        if (code !== "EEXIST") throw error;
        const completed = await waitFor(dayTrt);
        if (completed) return completed;
        lockHandle = await fs.open(lockPath(dayTrt), "wx");
      }
      const existing = await read(dayTrt);
      return existing?.bundle ?? (await task());
    } finally {
      await lockHandle?.close().catch(() => undefined);
      if (lockHandle) await fs.unlink(lockPath(dayTrt)).catch(() => undefined);
    }
  }

  /**
   * Writes one immutable random-named candidate locally and to B2, requiring remote
   * persistence on Vercel, then returns the freshest candidate now stored for that day.
   */
  async function write(bundle: ForecastBundle): Promise<ForecastBundle> {
    const name = `${FORECAST_FILE_PREFIX}-${bundle.dayTrt}-${randomUUID()}.json`;
    const localPath = path.join(temporaryDirectory, name);
    const storedRemotely = await writeFile(
      localPath,
      remoteKey(name),
      JSON.stringify(bundle),
    );
    if (process.env.VERCEL && !storedRemotely) {
      await fs.unlink(localPath).catch(() => undefined);
      throw new Error("The daily forecast candidate could not be persisted to B2.");
    }
    return (await read(bundle.dayTrt))?.bundle ?? bundle;
  }

  return { read, findLatest, runExclusive, write };
}
