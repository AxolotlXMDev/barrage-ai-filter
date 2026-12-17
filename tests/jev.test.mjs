import assert from "node:assert/strict";
import test from "node:test";
import { setHttpRequester } from "../src/extension/http.ts";
import {
  buildDecisionRequest,
  createDecisionBatches,
  parseDecisionResponse,
  requestDecisions,
} from "../src/services/jev.ts";

test("buildDecisionRequest uses custom systemPrompt and question", () => {
  const req = buildDecisionRequest(
    ["弹幕1", "弹幕2"],
    "自定义系统提示",
    "这条弹幕是否包含广告？",
    "custom-model",
  );
  assert.equal(req.model, "custom-model");
  assert.equal(req.state, "自定义系统提示");
  assert.equal(req.questions.dm_0.instructions.question, "这条弹幕是否包含广告？");
  assert.equal(req.questions.dm_1.instructions.danmaku, "弹幕2");
});

test("parseDecisionResponse extracts probabilities, inputTokens, and cost", () => {
  const parsed = parseDecisionResponse(
    {
      model: "openrouter/jev",
      answers: {
        dm_0: { type: "noul", noul: 0.15 },
        dm_1: { type: "noul", noul: 0.88 },
      },
      usage: { input_tokens: 345, cost: 0.0021 },
    },
    ["a", "b"],
  );
  assert.equal(parsed.model, "openrouter/jev");
  assert.deepEqual(parsed.items, [
    { text: "a", probability: 0.15 },
    { text: "b", probability: 0.88 },
  ]);
  assert.deepEqual(parsed.usage, { inputTokens: 345, cost: 0.0021 });
});

test("requestDecisions tracks requestCount and retryCount on 429 retry", async () => {
  let calls = 0;
  setHttpRequester(async () => {
    calls++;
    if (calls === 1) {
      return {
        status: 429,
        statusText: "Too Many Requests",
        ok: false,
        headers: { "retry-after": "0.01" },
        async text() {
          return "";
        },
      };
    }
    return {
      status: 200,
      statusText: "OK",
      ok: true,
      headers: {},
      async text() {
        return JSON.stringify({
          answers: { dm_0: { type: "noul", noul: 0.25 } },
          usage: { input_tokens: 50, cost: 0.0005 },
        });
      },
    };
  });

  try {
    const result = await requestDecisions(["你好"], {
      baseUrl: "https://api.example.com/v1/systemone",
      model: "jev-latest",
      apiKey: "sk-test",
      requestTimeoutSeconds: 10,
    });

    assert.equal(result.requestCount, 2);
    assert.equal(result.retryCount, 1);
    assert.equal(result.items[0].probability, 0.25);
    assert.equal(result.usage.cost, 0.0005);
  } finally {
    setHttpRequester(null);
  }
});

test("createDecisionBatches enforces total byte budget and single-item limit", () => {
  // 200 条各 2KB 文本（约 400KB+），即使 batchSize=1000 也应按总字节预算拆分多批
  const mediumTexts = Array.from({ length: 200 }, (_, i) => `dm-${i}-` + "a".repeat(2000));
  const batches = createDecisionBatches(mediumTexts, 1000, "sys", "q");
  assert.ok(batches.length > 1, "expected multiple batches under total byte budget");
  assert.equal(
    batches.reduce((sum, b) => sum + b.length, 0),
    mediumTexts.length,
  );

  // 单条超限仍然抛错
  assert.throws(
    () => createDecisionBatches(["x".repeat(25_000)], 100, "sys", "q"),
    /超过 Jev 输入预算/,
  );
});
