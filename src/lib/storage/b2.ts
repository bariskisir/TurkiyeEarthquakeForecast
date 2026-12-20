/**
 * @fileoverview Backblaze B2 S3-compatible object storage and a local-file cache layer.
 * Remote failures and missing configuration always degrade quietly to local temporary storage.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

/** Low-level object operations used by the cache layer and its tests. */
export interface RemoteObjectStore {
  get: (key: string) => Promise<Uint8Array | null>;
  list: (prefix: string, namePrefix?: string) => Promise<string[]>;
  put: (key: string, body: string) => Promise<void>;
  delete: (key: string) => Promise<void>;
}

export interface B2Configuration {
  bucket: string;
  prefix: string;
  client: S3Client;
}

let configuration: B2Configuration | null | undefined;
let remoteStore: RemoteObjectStore | null | undefined;

/** Resolves B2 credentials lazily; incomplete environment configuration disables remote storage. */
function getConfiguration(): B2Configuration | null {
  if (configuration !== undefined) return configuration;
  const bucket = process.env.B2_BUCKET_NAME;
  const endpointValue = process.env.B2_ENDPOINT;
  const region = process.env.B2_REGION;
  const accessKeyId = process.env.B2_KEY_ID;
  const secretAccessKey = process.env.B2_APPLICATION_KEY;
  if (!bucket || !endpointValue || !region || !accessKeyId || !secretAccessKey) {
    configuration = null;
    return null;
  }
  configuration = {
    bucket,
    prefix: (process.env.B2_CACHE_PREFIX ?? "turkiye-earthquake-cache/v1").replace(/^\/+|\/+$/g, ""),
    client: new S3Client({
      endpoint: endpointValue.startsWith("http") ? endpointValue : `https://${endpointValue}`,
      region,
      credentials: { accessKeyId, secretAccessKey },
    }),
  };
  return configuration;
}

/**
 * Wraps an S3 client as a namespaced object store. Keys passed to callers are logical
 * cache keys; the configured prefix is prepended transparently.
 */
export function createRemoteStore(config: B2Configuration): RemoteObjectStore {
  const objectKey = (key: string) => `${config.prefix}/${key.replace(/^\/+/, "")}`;

  return {
    async get(key) {
      const response = await config.client.send(
        new GetObjectCommand({ Bucket: config.bucket, Key: objectKey(key) }),
      );
      return response.Body ? response.Body.transformToByteArray() : null;
    },

    async list(prefix, namePrefix = "") {
      const remotePrefix = `${objectKey(prefix).replace(/\/+$/, "")}/${namePrefix}`;
      const keys: string[] = [];
      let continuationToken: string | undefined;
      do {
        const response = await config.client.send(
          new ListObjectsV2Command({
            Bucket: config.bucket,
            Prefix: remotePrefix,
            ContinuationToken: continuationToken,
          }),
        );
        for (const object of response.Contents ?? []) {
          if (object.Key) keys.push(object.Key.slice(config.prefix.length + 1));
        }
        continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
      } while (continuationToken);
      return keys;
    },

    async put(key, body) {
      await config.client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: objectKey(key),
          Body: body,
          ContentType: "application/json",
        }),
      );
    },

    async delete(key) {
      await config.client.send(
        new DeleteObjectCommand({ Bucket: config.bucket, Key: objectKey(key) }),
      );
    },
  };
}

/** Returns the configured remote store, or null when local-only mode is active. */
function getRemoteStore(): RemoteObjectStore | null {
  if (remoteStore !== undefined) return remoteStore;
  const config = getConfiguration();
  remoteStore = config ? createRemoteStore(config) : null;
  return remoteStore;
}

/** Writes a file atomically by renaming a sibling temporary file into place. */
async function writeLocal(filePath: string, body: Uint8Array | string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await fs.writeFile(temporaryPath, body);
  try {
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? (error as NodeJS.ErrnoException).code : undefined;
    if (code !== "EEXIST" && code !== "EPERM") throw error;
    await fs.unlink(filePath).catch(() => undefined);
    await fs.rename(temporaryPath, filePath);
  }
}

export type CacheLog = (entry: Record<string, unknown>) => void;

/**
 * Creates the local/remote cache facade used by the catalogue and forecast stores.
 * Every method tolerates unavailable B2 by falling back to local files where applicable.
 */
export function createCachedFileStore(
  remoteProvider: () => RemoteObjectStore | null = getRemoteStore,
  log?: CacheLog,
) {
  function optionalRemote(): RemoteObjectStore | null {
    try {
      return remoteProvider();
    } catch {
      return null;
    }
  }

  /** Copies a remote object into the local cache path when the local file is absent. */
  async function ensureCachedFile(filePath: string, key: string): Promise<boolean> {
    try {
      await fs.access(filePath);
      return true;
    } catch {
      const remote = optionalRemote();
      if (!remote) return false;
      const started = Date.now();
      try {
        const body = await remote.get(key);
        log?.({
          event: "b2_cache_get",
          namespace: key.split("/")[0],
          durationMs: Date.now() - started,
          bytes: body?.byteLength ?? 0,
          outcome: body ? "hit" : "miss",
        });
        if (!body) return false;
        await writeLocal(filePath, body);
        return true;
      } catch {
        log?.({
          event: "b2_cache_get",
          namespace: key.split("/")[0],
          durationMs: Date.now() - started,
          outcome: "error",
        });
        return false;
      }
    }
  }

  /** Lists remote keys under a logical directory, optionally with a filename prefix. */
  async function listCacheKeys(prefix: string, namePrefix = ""): Promise<string[]> {
    const remote = optionalRemote();
    if (!remote) return [];
    const started = Date.now();
    try {
      const keys = await remote.list(prefix, namePrefix);
      log?.({
        event: "b2_cache_list",
        namespace: prefix.split("/")[0],
        durationMs: Date.now() - started,
        count: keys.length,
        scoped: namePrefix.length > 0,
        outcome: "ok",
      });
      return keys;
    } catch {
      log?.({
        event: "b2_cache_list",
        namespace: prefix.split("/")[0],
        durationMs: Date.now() - started,
        scoped: namePrefix.length > 0,
        outcome: "error",
      });
      return [];
    }
  }

  /** Deletes all but the lexicographically newest `.json` object under a prefix. */
  async function pruneCachePrefixToLatest(prefix: string): Promise<void> {
    const remote = optionalRemote();
    if (!remote) return;
    try {
      const keys = (await remote.list(prefix)).filter((key) => key.endsWith(".json")).sort();
      await Promise.allSettled(keys.slice(0, -1).map((key) => remote.delete(key)));
    } catch {
      return;
    }
  }

  /** Materializes every remote object under a prefix into a local directory. */
  async function hydrateCacheDirectory(directory: string, prefix: string): Promise<void> {
    await fs.mkdir(directory, { recursive: true });
    const keys = await listCacheKeys(prefix);
    await Promise.all(
      keys.map((key) => ensureCachedFile(path.join(directory, path.basename(key)), key)),
    );
  }

  /** Writes locally, then mirrors to B2 when available; returns whether remote upload succeeded. */
  async function writeCachedFile(filePath: string, key: string, body: string): Promise<boolean> {
    await writeLocal(filePath, body);
    const remote = optionalRemote();
    if (!remote) return false;
    try {
      await remote.put(key, body);
      return true;
    } catch {
      return false;
    }
  }

  return { ensureCachedFile, listCacheKeys, pruneCachePrefixToLatest, hydrateCacheDirectory, writeCachedFile };
}

const defaultStore = createCachedFileStore(
  getRemoteStore,
  process.env.VERCEL ? (entry) => console.info(JSON.stringify(entry)) : undefined,
);

export const ensureCachedFile = defaultStore.ensureCachedFile;
export const listCacheKeys = defaultStore.listCacheKeys;
export const pruneCachePrefixToLatest = defaultStore.pruneCachePrefixToLatest;
export const hydrateCacheDirectory = defaultStore.hydrateCacheDirectory;
export const writeCachedFile = defaultStore.writeCachedFile;
