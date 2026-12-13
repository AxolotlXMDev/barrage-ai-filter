import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { emptyStats } from "../src/core/cost.ts";
import {
  exportVideoResultsToJson,
  parseImportedVideoResults,
  validVideoRecord,
} from "../src/extension/video-cache.ts";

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
