import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { emptyStats } from "../src/core/cost.ts";
import {
  exportVideoResultsToJson,
  parseImportedVideoResults,
  validVideoRecord,
} from "../src/extension/video-cache.ts";

function makeRecord(cid, title = `Video ${cid}`) {
  return {
    version: 2,
    cid,
    aid: cid + 1000,
    url: `https://www.bilibili.com/video/BV1xx${cid}`,
    title,
    duration: 120,
    profileId: "default",
    profileName: "default",
    analyzedAt: 1700000000000 + cid,
    complete: true,
    stats: emptyStats("USD"),
    items: [
      { text: "好听", time: 5, source: "ai", probability: 0.1 },
      { text: "剧透", time: 15, source: "rule-hide" },
    ],
  };
}

// 在导入 background.ts（v2）之前，先创建一个真实的 v1 IndexedDB（仅含 video-results 表）
async function seedLegacyV1Database(record) {
  await new Promise((resolve, reject) => {
    const req = indexedDB.open("barrage-ai-filter", 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("video-results")) {
        db.createObjectStore("video-results", { keyPath: "cid" });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction("video-results", "readwrite");
      tx.objectStore("video-results").put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

await seedLegacyV1Database(makeRecord(505, "Legacy V1 Video"));

let listener = null;
globalThis.chrome = {
  runtime: {
    onMessage: {
      addListener(fn) {
        listener = fn;
      },
    },
    async sendMessage(msg) {
      return new Promise((resolve) => {
        listener(msg, {}, resolve);
      });
    },
  },
};

await import("../src/extension/background.ts");
const {
  getVideoCache,
  putVideoCache,
  bulkPutVideoCache,
  deleteVideoCache,
  listVideoCacheSummaries,
  exportAllVideoCaches,
  clearVideoCache,
} = await import("../src/extension/video-cache.ts");

test("IndexedDB migrates v1 video-results into v2 video-summaries losslessly", async () => {
  const summaries = await listVideoCacheSummaries();
  assert.equal(summaries.length, 1);
  assert.equal(summaries[0].cid, 505);
  assert.equal(summaries[0].title, "Legacy V1 Video");
  assert.equal(summaries[0].totalItems, 2);
  assert.equal("items" in summaries[0], false);

  const full = await getVideoCache(505);
  assert.equal(full?.items.length, 2);
  assert.equal(full?.items[1].text, "剧透");
});

test("IndexedDB per-cid put/get/list/delete/clear and JSON export/import", async () => {
  await clearVideoCache();

  const r1 = makeRecord(101);
  const r2 = makeRecord(202);
  assert.equal(validVideoRecord(r1), true);

  await putVideoCache(r1);
  await putVideoCache(r2);

  const fetched = await getVideoCache(101);
  assert.equal(fetched?.title, "Video 101");

  const summaries = await listVideoCacheSummaries();
  assert.equal(summaries.length, 2);
  assert.equal(summaries[0].cid, 202);
  assert.equal("items" in summaries[0], false);

  const exportedJson = exportVideoResultsToJson(await exportAllVideoCaches());
  const parsed = parseImportedVideoResults(exportedJson);
  assert.equal(parsed.length, 2);

  await deleteVideoCache(101);
  assert.equal(await getVideoCache(101), null);
  assert.equal((await listVideoCacheSummaries()).length, 1);

  parsed[0].title = "Overwritten";
  await bulkPutVideoCache(parsed);
  assert.equal((await getVideoCache(202))?.title, "Overwritten");

  const cleared = await clearVideoCache();
  assert.equal(cleared, 2);
  assert.equal((await listVideoCacheSummaries()).length, 0);
});
