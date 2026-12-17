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
  storage: {
    local: {
      async get(key) {
        return memStore.has(key) ? { [key]: memStore.get(key) } : {};
      },
      async set(obj) {
        for (const [k, v] of Object.entries(obj)) memStore.set(k, v);
      },
    },
  },
  runtime: {
    onMessage: {
      addListener(fn) {
        messageListener = fn;
      },
    },
    async sendMessage(msg) {
      if (msg.type === "lf-main-world") {
        if (msg.operation === "read-playback-time") {
          return { ok: true, result: { currentTime: mockPlaybackTime, duration: 120 } };
        }
        if (msg.operation === "control-playback" || msg.operation === "seek") {
          return { ok: true, result: "ok" };
        }
        return {
          ok: true,
          result: {
            cid: 9001,
            aid: 8001,
            title: "测试视频",
            cover: "",
            danmakuCount: "4",
            duration: 120,
            upName: "测试UP",
          },
        };
      }
      return new Promise((resolve) => {
        messageListener(msg, {}, resolve);
      });
    },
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
let lastAiBody = null;

await import("../src/extension/background.ts");
const { setHttpRequester } = await import("../src/extension/http.ts");
setHttpRequester(async (_url, init) => {
  aiCalls++;
  const body = JSON.parse(init.body);
  lastAiBody = body;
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
});
const { clearVideoCache, getVideoCache } = await import("../src/extension/video-cache.ts");
const { store } = await import("../src/services/state.ts");
const { analyzeEpisode, selectDynamicWindowTargets, stop } = await import("../src/services/engine.ts");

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

test("selectDynamicWindowTargets waits until lead window and batches full window ahead", () => {
  const items = [
    { text: "a", time: 5, source: "ai", probability: 0.1 },
    { text: "b", time: 29, source: "ai", probability: 0.1 },
    { text: "c", time: 31, source: "pending" },
    { text: "d", time: 60, source: "pending" },
    { text: "e", time: 65, source: "pending" },
    { text: "f", time: 90, source: "pending" },
  ];

  // 0s, 10s, 27s: next pending at 31s is outside 3s lead -> null (no request)
  assert.equal(selectDynamicWindowTargets(items, 0, 30), null);
  assert.equal(selectDynamicWindowTargets(items, 10, 30), null);
  assert.equal(selectDynamicWindowTargets(items, 27, 30), null);

  // 28s: 31s enters 3s lead -> fetch [26, 31 + 30 = 61]
  const win1 = selectDynamicWindowTargets(items, 28, 30);
  assert.ok(win1);
  assert.equal(win1.winStart, 26);
  assert.equal(win1.winEnd, 61);
  assert.deepEqual(
    win1.targetInputs.map((x) => x.text),
    ["c", "d"],
  );

  // Seeking forward to 90s picks up [88, 120]
  const winSeek = selectDynamicWindowTargets(items, 90, 30);
  assert.ok(winSeek);
  assert.equal(winSeek.winStart, 88);
  assert.equal(winSeek.winEnd, 120);
  assert.deepEqual(
    winSeek.targetInputs.map((x) => x.text),
    ["f"],
  );

  // Seeking backward to already-decided range -> null
  assert.equal(selectDynamicWindowTargets(items, 12, 30), null);
});

test("per-video profile selection persists per cid and falls back to default", async () => {
  const def = createDefaultProfile();
  const p2 = createEmptyProfile("p2", "Second");
  await store.saveSettings({ profiles: [def, p2], activeProfileId: "default", mode: "manual" });
  store.resetForUrlChange();
  await store.saveSettings({ activeProfileId: "default" });

  // 打开视频 1001 并切换配置为 p2
  store.patch({ cid: 1001 });
  await store.applyVideoProfile(1001);
  assert.equal(store.get().activeProfileId, "default");
  await store.setActiveProfile("p2");
  assert.equal(store.get().activeProfileId, "p2");

  // 切换到未配置过的新视频 2002 -> 使用全局默认 default
  store.resetForUrlChange();
  store.patch({ cid: 2002 });
  assert.equal(await store.applyVideoProfile(2002), false);
  assert.equal(store.get().activeProfileId, "default");

  // 重新打开视频 1001 -> 恢复上次选择的 p2
  store.resetForUrlChange();
  store.patch({ cid: 1001 });
  assert.equal(await store.applyVideoProfile(1001), true);
  assert.equal(store.get().activeProfileId, "p2");

  // 在视频 1001 上将新视频默认设为 p2 后再切回 default，不影响新视频默认 p2
  await store.saveSettings({ profiles: [def, p2], globalProfileId: "p2" });
  assert.equal(store.get().globalProfileId, "p2");
  await store.setActiveProfile("default");
  assert.equal(store.get().activeProfileId, "default");
  assert.equal(store.get().globalProfileId, "p2");

  // 打开未记忆的新视频 3003 -> 使用新视频默认 p2
  store.resetForUrlChange();
  store.patch({ cid: 3003 });
  assert.equal(await store.applyVideoProfile(3003), false);
  assert.equal(store.get().activeProfileId, "p2");

  // 重载设置后依然保留 globalProfileId === p2
  const loaded = await store.loadSettings();
  assert.equal(loaded?.activeProfileId, "p2");
  assert.equal(store.get().globalProfileId, "p2");

  // 若 p2 被删除，已记忆 p2 的视频回退到全局默认 default
  store.patch({ cid: 4004 });
  await store.setActiveProfile("p2");
  await store.saveSettings({ profiles: [def] });
  assert.equal(await store.applyVideoProfile(4004), false);
  assert.equal(store.get().activeProfileId, "default");
});

test("analyzeEpisode interpolates prompt template variables into Jev request", async () => {
  await clearVideoCache();
  lastAiBody = null;
  segData = [{ text: "测试弹幕", progressMs: 1000 }];

  const def = createDefaultProfile();
  def.apiKey = "sk-test";
  def.systemPrompt = "视频：${video_name}；UP：${up_name}";
  def.question = "在《${vedio_name}》中是否剧透？";
  await store.saveSettings({ profiles: [def], activeProfileId: "default", mode: "manual" });

  store.patch({ upName: "测试UP" });
  const res = await analyzeEpisode({ mode: "manual", force: true });
  assert.equal(res.ok, true);
  assert.equal(lastAiBody?.state, "视频：测试视频；UP：测试UP");
  assert.equal(lastAiBody?.questions?.dm_0?.instructions?.question, "在《测试视频》中是否剧透？");
});

test("incomplete dynamic cache switched to full-episode mode finishes remaining pending items", async () => {
  await clearVideoCache();
  aiCalls = 0;
  mockPlaybackTime = 0;
  segData = [
    { text: "开头弹幕", progressMs: 5000 },
    { text: "中段剧透", progressMs: 45000 },
    { text: "结尾弹幕", progressMs: 90000 },
  ];

  // 先用动态窗口模式产生不完整缓存
  const def = createDefaultProfile();
  def.apiKey = "sk-test";
  def.dynamicWindowSeconds = 30;
  await store.saveSettings({ profiles: [def], activeProfileId: "default", mode: "manual" });
  const partialRes = await analyzeEpisode({ mode: "manual", force: true });
  assert.equal(partialRes.ok, true);
  assert.equal(aiCalls, 1);
  assert.equal(store.get().analysisComplete, false);
  stop(false);

  // 切回全集模式（dynamicWindowSeconds = 0）且不强制重跑：应补齐剩余 pending，而非直接返回半成品
  def.dynamicWindowSeconds = 0;
  await store.saveSettings({ profiles: [def], activeProfileId: "default", mode: "manual" });
  const fullRes = await analyzeEpisode({ mode: "manual", force: false });
  assert.equal(fullRes.ok, true);
  assert.equal(aiCalls, 2);
  // 已分析的“开头弹幕”不应重复发给 AI，只发剩余两条
  assert.deepEqual(lastAiTexts.sort(), ["中段剧透", "结尾弹幕"]);
  assert.equal(store.get().analysisComplete, true);
  assert.equal(store.get().analysisItems.every((i) => i.source !== "pending"), true);

  const cached = await getVideoCache(9001);
  assert.equal(cached?.complete, true);
  assert.equal(cached?.items.length, 3);
});

test("incomplete dynamic cache resumes window at new playback time without losing prior decisions", async () => {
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
  await analyzeEpisode({ mode: "manual", force: true });
  assert.equal(aiCalls, 1);
  stop(false);

  // 播放进度跳到 40s，再次触发 analyzeEpisode(force=false)：复用缓存并只分析 [38s, 70s]
  mockPlaybackTime = 40;
  const resumed = await analyzeEpisode({ mode: "manual", force: false });
  assert.equal(resumed.ok, true);
  assert.equal(aiCalls, 2);
  assert.deepEqual(lastAiTexts, ["中段剧透"]);
  const items = store.get().analysisItems;
  assert.equal(items[0].source, "ai");
  assert.equal(items[1].source, "ai");
  assert.equal(items[2].source, "pending");
  stop(false);
});
