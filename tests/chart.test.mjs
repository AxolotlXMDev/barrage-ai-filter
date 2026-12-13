import assert from "node:assert/strict";
import test from "node:test";
import { buildRetentionSeries, isItemHidden } from "../src/core/chart.ts";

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
