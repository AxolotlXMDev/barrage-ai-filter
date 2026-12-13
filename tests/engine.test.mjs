import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultProfile, createEmptyProfile } from "../src/core/profiles.ts";

function varint(n) {
  const out = [];
  let v = n >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return out;
}

function encodeDmSeg(items) {
  const encoder = new TextEncoder();
  const bytes = [];
  for (const item of items) {
    const textBytes = encoder.encode(item.text);
    const elem = [
      0x10,
      ...varint(item.progressMs),
      0x3a,
      ...varint(textBytes.length),
      ...textBytes,
    ];
    bytes.push(0x0a, ...varint(elem.length), ...elem);
  }
  return new Uint8Array(bytes);
}

const memStore = new Map();
let messageListener = null;
let mockPlaybackTime = 0;

globalThis.location = { href: "https://www.bilibili.com/video/BV1test001" };

globalThis.chrome = {
  runtime: {
    onMessage: {
      addListener(fn) {
        messageListener = fn;
      },
    },
    async sendMessage(msg) {
      return new Promise((resolve) => {
        messageListener(msg, {}, resolve);
      });
    },
  },
};

globalThis.LFStore = {
  async get(key, fallback) {
    return memStore.has(key) ? memStore.get(key) : fallback;
  },
  async set(key, value) {
    memStore.set(key, value);
  },
};

globalThis.LFRuntime = {
  liveDebug: false,
  print() {},
  mountHot() {},
  trackNode() {},
  async runInMainWorld(_fn, opts) {
    const args = opts?.args ?? [];
    if (args[0] === "__playback_time__") {
      return { currentTime: mockPlaybackTime, duration: 120 };
    }
    if (typeof args[0] === "string") return "ok";
    if (typeof args[0] === "number") return "ok";
    return {
      cid: 9001,
      aid: 8001,
      title: "测试视频",
      cover: "",
      danmakuCount: "4",
      duration: 120,
    };
  },
};

let segData = [];
globalThis.fetch = async (url) => {
  if (String(url).includes("segment_index=1")) {
    return new Response(encodeDmSeg(segData), { status: 200 });
  }
  return new Response(new Uint8Array(), { status: 200 });
};

let aiCalls = 0;
let lastAiTexts = [];
globalThis.LFHttp = {
  async request(_url, init) {
    aiCalls++;
    const body = JSON.parse(init.body);
    const entries = Object.entries(body.questions);
    lastAiTexts = entries.map(([, q]) => q.instructions.danmaku);
    const answers = Object.fromEntries(
      entries.map(([k, q]) => [
        k,
        {
          type: "noul",
          noul: q.instructions.danmaku.includes("剧透") ? 0.92 : 0.1,
        },
      ]),
    );
    return {
      status: 200,
      statusText: "OK",
      ok: true,
      headers: {},
      async text() {
        return JSON.stringify({
          model: body.model,
          answers,
          usage: { input_tokens: 100, cost: 0.001 },
        });
      },
    };
  },
};

await import("../src/extension/background.ts");
const { clearVideoCache, getVideoCache } = await import("../src/extension/video-cache.ts");
const { store } = await import("../src/services/state.ts");
const { analyzeEpisode, stop } = await import("../src/services/engine.ts");

test("engine runs rules + AI, shares cache across profiles, and supports force overwrite", async () => {
  await clearVideoCache();
  aiCalls = 0;
  segData = [
    { text: "打卡", progressMs: 2000 },
    { text: "前方剧透", progressMs: 5000 },
    { text: "好好看", progressMs: 8000 },
    { text: "好好看", progressMs: 12000 },
  ];

  const def = createDefaultProfile();
  def.apiKey = "sk-test";
  def.rules = [
    {
      id: "r1",
      enabled: true,
      type: "regex",
      pattern: "^打卡$",
      flags: "",
      action: "force_hide",
    },
  ];
  const p2 = createEmptyProfile("p2", "Second");
  p2.hideThreshold = 0.5;

  await store.saveSettings({ profiles: [def, p2], activeProfileId: "default", mode: "auto" });

  const res1 = await analyzeEpisode({ mode: "auto", resumeOnDone: false });
  assert.equal(res1.ok, true);
  assert.equal(aiCalls, 1);
  // "打卡" 被规则屏蔽，未发给 AI；"好好看" 去重只发 1 次
  assert.deepEqual(lastAiTexts.sort(), ["前方剧透", "好好看"]);
  assert.equal(store.get().stats.requestCount, 1);
  assert.equal(store.get().stats.apiCostUsd, 0.001);
  assert.equal(store.shouldHide("打卡"), true);
  assert.equal(store.shouldHide("前方剧透"), true);
  assert.equal(store.shouldHide("好好看"), false);

  // 切换到 p2 后以自动模式再跑：命中共享缓存，不再调用 AI
  await store.setActiveProfile("p2");
  store.resetForUrlChange();
  const res2 = await analyzeEpisode({ mode: "auto", resumeOnDone: false });
  assert.equal(res2.ok, true);
  assert.equal(aiCalls, 1);
  assert.equal(store.get().analyzedProfileName, "default");

  // 使用 p2 强制重新分析：覆盖缓存
  const res3 = await analyzeEpisode({ mode: "manual", force: true });
  assert.equal(res3.ok, true);
  assert.equal(aiCalls, 2);
  const cached = await getVideoCache(9001);
  assert.equal(cached?.profileName, "Second");
});

test("engine dynamic window mode only decides items within window initially", async () => {
  await clearVideoCache();
  aiCalls = 0;
  mockPlaybackTime = 0;
  segData = [
    { text: "开头弹幕", progressMs: 5000 },
    { text: "中段剧透", progressMs: 45000 },
    { text: "结尾弹幕", progressMs: 90000 },
  ];

  const def = createDefaultProfile();
  def.apiKey = "sk-test";
  def.dynamicWindowSeconds = 30;
  await store.saveSettings({ profiles: [def], activeProfileId: "default", mode: "manual" });

  const res = await analyzeEpisode({ mode: "manual", force: true });
  assert.equal(res.ok, true);
  assert.equal(aiCalls, 1);
  assert.deepEqual(lastAiTexts, ["开头弹幕"]);

  const items = store.get().analysisItems;
  assert.equal(items.length, 3);
  assert.equal(items[0].source, "ai");
  assert.equal(items[1].source, "pending");
  assert.equal(items[2].source, "pending");
  assert.equal(store.get().analysisComplete, false);

  stop(false);
});
