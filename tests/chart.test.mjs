import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRetentionSeries,
  buildThresholdDistribution,
  dedupeDanmakuItems,
  isItemHidden,
} from "../src/core/chart.ts";

test("isItemHidden respects source, threshold, and interceptEnabled", () => {
  assert.equal(isItemHidden({ text: "a", time: 1, source: "rule-hide" }, 0.9, true), true);
  assert.equal(isItemHidden({ text: "a", time: 1, source: "rule-show" }, 0.1, true), false);
  assert.equal(isItemHidden({ text: "a", time: 1, source: "pending" }, 0.1, true), false);
  assert.equal(
    isItemHidden({ text: "a", time: 1, source: "ai", probability: 0.7 }, 0.7, true),
    true,
  );
  assert.equal(
    isItemHidden({ text: "a", time: 1, source: "ai", probability: 0.69 }, 0.7, true),
    false,
  );
  assert.equal(
    isItemHidden({ text: "a", time: 1, source: "rule-hide" }, 0.7, false),
    false,
  );
});

test("buildRetentionSeries returns 100% for empty buckets and computes keptPercent", () => {
  const items = [
    { text: "k1", time: 1, source: "ai", probability: 0.1 },
    { text: "h1", time: 2, source: "ai", probability: 0.9 },
    // bucket for 10~20s has no items -> 100%
    { text: "k2", time: 25, source: "rule-show" },
  ];
  const series = buildRetentionSeries(items, 30, 0.7, true, 3);
  assert.equal(series.length, 3);
  assert.equal(series[0].total, 2);
  assert.equal(series[0].hidden, 1);
  assert.equal(series[0].keptPercent, 50);

  assert.equal(series[1].total, 0);
  assert.equal(series[1].keptPercent, 100);

  assert.equal(series[2].total, 1);
  assert.equal(series[2].hidden, 0);
  assert.equal(series[2].keptPercent, 100);
});

test("dedupeDanmakuItems merges duplicates, preserves earliest time, and upgrades pending", () => {
  const items = [
    { text: "剧透预警", time: 20, source: "pending" },
    { text: " 剧透预警 ", time: 12, source: "ai", probability: 0.91 },
    { text: "哈哈", time: 5, source: "ai", probability: 0.05 },
    { text: "哈哈", time: 30, source: "ai", probability: 0.05 },
  ];
  const deduped = dedupeDanmakuItems(items);
  assert.equal(deduped.length, 2);
  assert.equal(deduped[0].text, "剧透预警");
  assert.equal(deduped[0].time, 12);
  assert.equal(deduped[0].count, 2);
  assert.equal(deduped[0].source, "ai");
  assert.equal(deduped[0].probability, 0.91);
  assert.equal(deduped[1].text, "哈哈");
  assert.equal(deduped[1].time, 5);
  assert.equal(deduped[1].count, 2);
});

test("buildThresholdDistribution bins AI probabilities into 0.1 buckets", () => {
  const empty = buildThresholdDistribution([]);
  assert.equal(empty.length, 10);
  assert.equal(empty.every((b) => b.count === 0 && b.percent === 0), true);

  const items = [
    { text: "rh", time: 1, source: "rule-hide" },
    { text: "rs", time: 2, source: "rule-show" },
    { text: "pd", time: 3, source: "pending" },
    { text: "a0", time: 4, source: "ai", probability: 0.0 },
    { text: "a1", time: 5, source: "ai", probability: 0.09 },
    { text: "a2", time: 6, source: "ai", probability: 0.1 },
    { text: "a3", time: 7, source: "ai", probability: 0.7 },
    { text: "a4", time: 8, source: "ai", probability: 0.99 },
    { text: "a5", time: 9, source: "ai", probability: 1.0 },
  ];
  const bins = buildThresholdDistribution(items, 10);
  assert.equal(bins.length, 10);
  assert.equal(bins[0].count, 2); // 0.0, 0.09
  assert.equal(bins[1].count, 1); // 0.1
  assert.equal(bins[7].count, 1); // 0.7
  assert.equal(bins[9].count, 2); // 0.99, 1.0
  assert.equal(bins.reduce((s, b) => s + b.count, 0), 6);
  assert.ok(Math.abs(bins.reduce((s, b) => s + b.percent, 0) - 100) < 1e-6);
});
