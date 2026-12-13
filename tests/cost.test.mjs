import assert from "node:assert/strict";
import test from "node:test";
import { computeCost, finalizeStats, formatAmount, formatCost } from "../src/core/cost.ts";

test("computeCost prioritizes platform apiCostUsd over custom pricing", () => {
  const res = computeCost(1_000_000, 0.012, 10, "CNY");
  assert.equal(res.costSource, "api");
  assert.equal(res.amount, 0.012);
  assert.equal(res.currency, "USD");
});

test("computeCost estimates in CNY or USD when apiCostUsd is null", () => {
  const cny = computeCost(500_000, null, 2.0, "CNY");
  assert.equal(cny.costSource, "estimated");
  assert.equal(cny.amount, 1.0);
  assert.equal(cny.currency, "CNY");

  const stats = finalizeStats(
    { requestCount: 2, retryCount: 0, inputTokens: 500_000, apiCostUsd: null },
    2.0,
    "CNY",
  );
  assert.match(formatCost(stats), /^¥1\.000 \(估算\)$/);
});

test("computeCost returns none when neither api cost nor price is available", () => {
  const stats = finalizeStats(
    { requestCount: 1, retryCount: 0, inputTokens: 1000, apiCostUsd: null },
    null,
    "USD",
  );
  assert.equal(stats.costSource, "none");
  assert.equal(formatCost(stats), "—");
});

test("formatAmount preserves significant digits for micro-costs", () => {
  assert.equal(formatAmount(0.00000162, "USD"), "$0.00000162");
  assert.equal(formatAmount(0.0021, "USD"), "$0.0021");
  assert.equal(formatAmount(0, "CNY"), "¥0.0000");
  assert.equal(formatAmount(0.1234, "USD"), "$0.123");
});
