/**
 * @fileoverview B2 S3-compatible remote store and local/remote cache fallback tests.
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createCachedFileStore,
  createRemoteStore,
  type RemoteObjectStore,
} from "@/lib/storage/b2";

const directories: string[] = [];

async function temporaryDirectory(): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "earthquake-cache-test-"));
  directories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) =>
        fs.rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }),
      ),
  );
});

describe("cached file store", () => {
  test("filters filenames in the S3 request across all listing pages", async () => {
    const client = new S3Client({ region: "us-east-1" });
    const replies = [
      {
        Contents: [{ Key: "cache/v1/forecasts/day-a.json" }],
        IsTruncated: true,
        NextContinuationToken: "next-page",
      },
      { Contents: [{ Key: "cache/v1/forecasts/day-b.json" }] },
      { Contents: [] },
    ];
    const send = vi.spyOn(client, "send").mockImplementation(async () => replies.shift());
    const store = createCachedFileStore(() =>
      createRemoteStore({ client, bucket: "fixture", prefix: "cache/v1" }),
    );
    expect(await store.listCacheKeys("forecasts", "day-")).toEqual([
      "forecasts/day-a.json",
      "forecasts/day-b.json",
    ]);
    expect(send.mock.calls[0][0].input).toMatchObject({ Prefix: "cache/v1/forecasts/day-" });
    expect(send.mock.calls[1][0].input).toMatchObject({
      Prefix: "cache/v1/forecasts/day-",
      ContinuationToken: "next-page",
    });
    await store.listCacheKeys("catalog/updates");
    expect(send.mock.calls[2][0].input).toMatchObject({ Prefix: "cache/v1/catalog/updates/" });
    client.destroy();
  });

  test("hydrates, writes, lists and prunes remote objects", async () => {
    const objects = new Map<string, string>([
      ["catalog/updates/old.json", "old"],
      ["catalog/updates/latest.json", "latest"],
    ]);
    const remote: RemoteObjectStore = {
      get: async (key) =>
        objects.has(key) ? new TextEncoder().encode(objects.get(key)) : null,
      list: async (prefix) => [...objects.keys()].filter((key) => key.startsWith(prefix)),
      put: async (key, body) => {
        objects.set(key, body);
      },
      delete: async (key) => {
        objects.delete(key);
      },
    };
    const store = createCachedFileStore(() => remote);
    const directory = await temporaryDirectory();
    const hydrated = path.join(directory, "hydrated.json");
    expect(await store.ensureCachedFile(hydrated, "catalog/updates/latest.json")).toBe(true);
    expect(await fs.readFile(hydrated, "utf8")).toBe("latest");
    const written = path.join(directory, "written.json");
    expect(
      await store.writeCachedFile(written, "catalog/updates/written.json", "written"),
    ).toBe(true);
    expect(objects.get("catalog/updates/written.json")).toBe("written");
    await store.pruneCachePrefixToLatest("catalog/updates");
    expect([...objects.keys()].filter((key) => key.endsWith(".json"))).toEqual([
      "catalog/updates/written.json",
    ]);
  });

  test("keeps local writes operational without remote configuration", async () => {
    const store = createCachedFileStore(() => null);
    const directory = await temporaryDirectory();
    const file = path.join(directory, "local.json");
    expect(await store.writeCachedFile(file, "unused", "local")).toBe(false);
    expect(await fs.readFile(file, "utf8")).toBe("local");
    expect(await store.ensureCachedFile(path.join(directory, "missing.json"), "missing")).toBe(
      false,
    );
  });

  test("uses tmp without surfacing B2 initialization or request failures", async () => {
    const directory = await temporaryDirectory();
    const invalidConfiguration = createCachedFileStore(() => {
      throw new Error("invalid B2 configuration");
    });
    const localPath = path.join(directory, "configuration-fallback.json");
    expect(
      await invalidConfiguration.writeCachedFile(localPath, "cache/configuration-fallback.json", "local"),
    ).toBe(false);
    expect(await fs.readFile(localPath, "utf8")).toBe("local");
    expect(await invalidConfiguration.listCacheKeys("cache")).toEqual([]);

    const unavailableB2 = createCachedFileStore(() => ({
      get: async () => {
        throw new Error("B2 unavailable");
      },
      list: async () => {
        throw new Error("B2 unavailable");
      },
      put: async () => {
        throw new Error("B2 unavailable");
      },
      delete: async () => {
        throw new Error("B2 unavailable");
      },
    }));
    const fallbackPath = path.join(directory, "request-fallback.json");
    expect(await unavailableB2.ensureCachedFile(fallbackPath, "cache/missing.json")).toBe(false);
    expect(
      await unavailableB2.writeCachedFile(fallbackPath, "cache/request-fallback.json", "fallback"),
    ).toBe(false);
    expect(await fs.readFile(fallbackPath, "utf8")).toBe("fallback");
    expect(await unavailableB2.listCacheKeys("cache")).toEqual([]);
    await expect(
      unavailableB2.hydrateCacheDirectory(path.join(directory, "hydrated"), "cache"),
    ).resolves.toBeUndefined();
    await expect(unavailableB2.pruneCachePrefixToLatest("cache")).resolves.toBeUndefined();
  });
});
