import { finalizeStats, formatCost } from "../core/cost";
import { applyPromptVariables } from "../core/prompt-vars";
import type {
  AnalysisStats,
  DanmakuDecisionItem,
  ResolvedProfile,
  VideoAnalysisRecord,
} from "../core/types";
import {
  canonicalVideoUrl,
  getVideoCache,
  putVideoCache,
  videoNavigationKey,
} from "../extension/video-cache";
import { buildApiHeaders, resolveJevApi } from "./api-config";
import { fetchSegment } from "./bilibili";
import { classifyDanmakuBatch, type DecisionEntry } from "./classify";
import { checkAbort } from "./jev";
import { controlPlayback, readEpisodeInfo, readPlaybackTime, store } from "./state";

const MAX_SEGMENTS = 100;
let currentAbort: AbortController | null = null;
let currentRunId = 0;
let windowTimer: ReturnType<typeof setInterval> | null = null;

type StatsAccumulator = {
  requestCount: number;
  retryCount: number;
  inputTokens: number;
  apiCostUsd: number | null;
  hasApiBatch: boolean;
};

type WindowContext = {
  runId: number;
  cid: number;
  aid: number;
  url: string;
  title: string;
  duration: number;
  sourceComplete: boolean;
  profile: ResolvedProfile;
  signal: AbortSignal;
};

function clearWindowTimer(): void {
  if (windowTimer !== null) {
    clearInterval(windowTimer);
    windowTimer = null;
  }
}

function accFromStats(stats?: AnalysisStats): StatsAccumulator {
  if (!stats) {
    return {
      requestCount: 0,
      retryCount: 0,
      inputTokens: 0,
      apiCostUsd: null,
      hasApiBatch: false,
    };
  }
  return {
    requestCount: stats.requestCount,
    retryCount: stats.retryCount,
    inputTokens: stats.inputTokens,
    apiCostUsd: stats.apiCostUsd,
    hasApiBatch: stats.requestCount > 0,
  };
}

function buildDecisionsMap(items: DanmakuDecisionItem[]): Map<string, DecisionEntry> {
  const decisions = new Map<string, DecisionEntry>();
  for (const item of items) {
    if (item.source !== "pending") {
      decisions.set(item.text.trim(), {
        source: item.source,
        probability: item.probability,
      });
    }
  }
  return decisions;
}

function applyRecordToStore(record: VideoAnalysisRecord): void {
  store.patch({
    analysisItems: record.items,
    stats: record.stats,
    analyzedProfileName: record.profileName,
    analyzedAt: record.analyzedAt,
    analysisComplete: record.complete,
    duration: store.get().duration || record.duration,
    phase: "done",
    errorMsg: "",
  });
}

async function fetchAllDanmaku(cid: number, aid: number, signal: AbortSignal) {
  const items: { text: string; time: number }[] = [];
  let complete = false;
  for (let index = 1; index <= MAX_SEGMENTS; index++) {
    checkAbort(signal);
    try {
      const { elems } = await fetchSegment(cid, aid, index, { signal });
      checkAbort(signal);
      store.pushLog(`拉取弹幕段 #${index} 成功（${elems.length} 条）`);
      if (!elems.length) {
        complete = true;
        break;
      }
      for (const entry of elems) {
        if (entry.text.trim()) {
          items.push({ text: entry.text, time: Math.round(entry.progress / 1000) });
        }
      }
      store.patch({ totalCount: items.length });
    } catch (error) {
      checkAbort(signal);
      store.pushLog(
        `弹幕拉取未完成：${error instanceof Error ? error.message : String(error)}；本次不写入视频缓存`,
      );
      break;
    }
  }
  return { items, complete };
}

function mergeStats(
  prev: StatsAccumulator,
  delta: AnalysisStats,
  profile: ResolvedProfile,
): { acc: StatsAccumulator; stats: AnalysisStats } {
  const requestCount = prev.requestCount + delta.requestCount;
  const retryCount = prev.retryCount + delta.retryCount;
  const inputTokens = prev.inputTokens + delta.inputTokens;

  let apiCostUsd: number | null = prev.apiCostUsd;
  let hasApiBatch = prev.hasApiBatch;
  if (delta.requestCount > 0) {
    if (!hasApiBatch) {
      apiCostUsd = delta.apiCostUsd;
      hasApiBatch = true;
    } else {
      apiCostUsd =
        apiCostUsd !== null && delta.apiCostUsd !== null
          ? apiCostUsd + delta.apiCostUsd
          : null;
    }
  }

  return {
    acc: { requestCount, retryCount, inputTokens, apiCostUsd, hasApiBatch },
    stats: finalizeStats(
      { requestCount, retryCount, inputTokens, apiCostUsd },
      profile.inputPricePerMillion,
      profile.currency,
    ),
  };
}

export const DYNAMIC_WINDOW_LEAD_SECONDS = 3;

export function selectDynamicWindowTargets(
  items: DanmakuDecisionItem[],
  currentTime: number,
  windowSeconds: number,
  leadSeconds?: number,
): {
  winStart: number;
  winEnd: number;
  targetIndices: number[];
  targetInputs: { text: string; time: number }[];
} | null {
  const effectiveLead =
    leadSeconds ?? Math.min(DYNAMIC_WINDOW_LEAD_SECONDS, Math.max(0.5, windowSeconds / 2));
  const lookaheadStart = Math.max(0, currentTime - 2);
  const lookaheadEnd = currentTime + effectiveLead;

  let earliestPendingTime = Number.POSITIVE_INFINITY;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.source === "pending" && item.time >= lookaheadStart && item.time <= lookaheadEnd) {
      if (item.time < earliestPendingTime) {
        earliestPendingTime = item.time;
      }
    }
  }

  if (!Number.isFinite(earliestPendingTime)) return null;

  const winStart = lookaheadStart;
  const winEnd = Math.max(currentTime, earliestPendingTime) + windowSeconds;

  const targetIndices: number[] = [];
  const targetInputs: { text: string; time: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.source === "pending" && item.time >= winStart && item.time <= winEnd) {
      targetIndices.push(i);
      targetInputs.push({ text: item.text, time: item.time });
    }
  }

  if (targetInputs.length === 0) return null;
  return { winStart, winEnd, targetIndices, targetInputs };
}

function selectRangeTargets(
  items: DanmakuDecisionItem[],
  winStart: number,
  winEnd: number,
): {
  winStart: number;
  winEnd: number;
  targetIndices: number[];
  targetInputs: { text: string; time: number }[];
} {
  const targetIndices: number[] = [];
  const targetInputs: { text: string; time: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.source === "pending" && item.time >= winStart && item.time <= winEnd) {
      targetIndices.push(i);
      targetInputs.push({ text: item.text, time: item.time });
    }
  }
  return { winStart, winEnd, targetIndices, targetInputs };
}

/**
 * 统一执行一次窗口决策批次：分类目标弹幕 → 回填决策 → 合并统计 → 刷新 Store 与缓存。
 * 首窗分析与后续动态窗口推进复用同一实现。
 */
async function executeWindowPass(opts: {
  ctx: WindowContext;
  items: DanmakuDecisionItem[];
  targetIndices: number[];
  targetInputs: { text: string; time: number }[];
  winStart: number;
  winEnd: number;
  duration: number;
  acc: StatsAccumulator;
  decisions: Map<string, DecisionEntry>;
  isInitial?: boolean;
}): Promise<{
  items: DanmakuDecisionItem[];
  acc: StatsAccumulator;
  stats: AnalysisStats;
  allComplete: boolean;
}> {
  const { ctx, targetIndices, targetInputs, winStart, winEnd, duration, decisions, isInitial } =
    opts;
  const defaultRules = store.getDefaultProfile().rules;
  const retryPrefix = isInitial ? "首窗批次" : "窗口批次";

  const result = await classifyDanmakuBatch(targetInputs, ctx.profile, defaultRules, {
    signal: ctx.signal,
    existingDecisions: decisions,
    onRetry: (batchIndex, { attempt, delayMs, status }) => {
      if (ctx.runId === currentRunId) {
        store.pushLog(
          `${retryPrefix} #${batchIndex} HTTP ${status}，等待 ${(delayMs / 1000).toFixed(1)} 秒后重试（${attempt}/2）`,
        );
      }
    },
  });
  checkAbort(ctx.signal);
  if (ctx.runId !== currentRunId) throw new DOMException("已停止", "AbortError");

  for (const [k, v] of result.decisions) {
    decisions.set(k, v);
  }

  const nextItems = [...opts.items];
  for (const idx of targetIndices) {
    const orig = nextItems[idx];
    const dec = result.decisions.get(orig.text.trim());
    if (dec) {
      nextItems[idx] = { text: orig.text, time: orig.time, ...dec };
    }
  }

  const merged = mergeStats(opts.acc, result.stats, ctx.profile);
  const allComplete =
    ctx.sourceComplete && !nextItems.some((item) => item.source === "pending");
  const now = Date.now();
  const effectiveDuration = duration || ctx.duration;

  store.patch({
    analysisItems: nextItems,
    stats: merged.stats,
    analyzedProfileName: ctx.profile.name,
    analyzedAt: now,
    analysisComplete: allComplete,
    duration: effectiveDuration,
    phase: "done",
    errorMsg: "",
  });

  if (isInitial) {
    store.pushLog(
      `首窗 [${Math.floor(winStart)}s~${Math.ceil(winEnd)}s] 完成：处理 ${targetInputs.length}/${nextItems.length} 条，` +
        `请求 ${result.stats.requestCount} 次，费用 ${formatCost(result.stats)}`,
    );
  } else if (
    result.stats.requestCount > 0 ||
    result.ruleHiddenCount > 0 ||
    result.ruleShownCount > 0
  ) {
    store.pushLog(
      `动态窗口 [${Math.floor(winStart)}s~${Math.ceil(winEnd)}s]：处理 ${targetInputs.length} 条` +
        (result.stats.requestCount > 0
          ? `，请求 ${result.stats.requestCount} 次，输入 ${result.stats.inputTokens} tokens`
          : "（全部命中规则或已缓存）"),
    );
  }

  if (ctx.sourceComplete) {
    const record: VideoAnalysisRecord = {
      version: 2,
      cid: ctx.cid,
      aid: ctx.aid,
      url: canonicalVideoUrl(ctx.url),
      title: ctx.title,
      duration: effectiveDuration,
      profileId: ctx.profile.id,
      profileName: ctx.profile.name,
      analyzedAt: now,
      complete: allComplete,
      stats: merged.stats,
      items: nextItems,
    };
    await putVideoCache(record).catch(() => undefined);
  }

  if (allComplete && !isInitial) {
    store.pushLog(
      `全集动态决策完成：总请求 ${merged.stats.requestCount} 次，费用 ${formatCost(merged.stats)}`,
    );
  }

  return {
    items: nextItems,
    acc: merged.acc,
    stats: merged.stats,
    allComplete,
  };
}

function startDynamicWindowScheduler(opts: WindowContext & {
  initialAcc: StatsAccumulator;
  initialDecisions: Map<string, DecisionEntry>;
  immediate?: boolean;
}): void {
  clearWindowTimer();
  let busy = false;
  let retryAfter = 0;
  let acc: StatsAccumulator = { ...opts.initialAcc };
  const decisions = new Map<string, DecisionEntry>(opts.initialDecisions);

  const runWindowPass = async (): Promise<void> => {
    if (busy || opts.signal.aborted || opts.runId !== currentRunId) return;
    if (Date.now() < retryAfter) return;
    const currentItems = store.get().analysisItems;
    const hasPending = currentItems.some((item) => item.source === "pending");
    if (!hasPending) {
      clearWindowTimer();
      return;
    }
    busy = true;
    try {
      const { currentTime, duration } = await readPlaybackTime();
      if (opts.signal.aborted || opts.runId !== currentRunId) return;
      const selection = selectDynamicWindowTargets(
        currentItems,
        currentTime,
        opts.profile.dynamicWindowSeconds,
      );
      if (!selection) return;

      const passResult = await executeWindowPass({
        ctx: opts,
        items: store.get().analysisItems,
        targetIndices: selection.targetIndices,
        targetInputs: selection.targetInputs,
        winStart: selection.winStart,
        winEnd: selection.winEnd,
        duration,
        acc,
        decisions,
      });
      acc = passResult.acc;
      if (passResult.allComplete) {
        clearWindowTimer();
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      retryAfter = Date.now() + 5000;
      if (opts.runId === currentRunId) {
        store.pushLog(
          `动态窗口决策出错：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } finally {
      busy = false;
    }
  };

  if (opts.immediate) {
    void runWindowPass();
  }
  windowTimer = setInterval(() => {
    void runWindowPass();
  }, 1000);
}

/** 启动/切集时恢复共享视频缓存（多配置共享，自动模式不重复执行）。 */
export async function restoreLastVideo(): Promise<boolean> {
  const snapshot = store.get();
  if (!snapshot.cid || snapshot.phase !== "idle") return false;
  const cid = snapshot.cid;
  const generation = currentRunId;
  const url = location.href;
  try {
    const cached = await getVideoCache(cid);
    if (
      !cached ||
      generation !== currentRunId ||
      store.get().cid !== cid ||
      store.get().phase !== "idle" ||
      videoNavigationKey(location.href) !== videoNavigationKey(url)
    ) {
      return false;
    }
    const remembered = await store.getRememberedVideoProfile(cid);
    if (
      !remembered &&
      cached.profileId &&
      store.get().profiles.some((p) => p.id === cached.profileId)
    ) {
      store.patch({ activeProfileId: cached.profileId });
      void store.rememberVideoProfile(cid, cached.profileId);
    }
    applyRecordToStore(cached);
    store.pushLog(
      `已加载共享缓存（由「${cached.profileName}」分析，共 ${cached.items.length} 条弹幕${cached.complete ? "" : "，部分待决策"}）`,
    );

    const profile = applyPromptVariables(
      store.getResolvedProfile(),
      store.getPromptContext(),
    );
    if (!cached.complete && profile.dynamicWindowSeconds > 0) {
      currentAbort?.abort();
      const abort = new AbortController();
      currentAbort = abort;
      startDynamicWindowScheduler({
        runId: currentRunId,
        cid,
        aid: cached.aid,
        url,
        title: cached.title,
        duration: cached.duration,
        sourceComplete: true,
        profile,
        signal: abort.signal,
        initialAcc: accFromStats(cached.stats),
        initialDecisions: buildDecisionsMap(cached.items),
        immediate: true,
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function analyzeEpisode(opts: {
  mode?: "manual" | "auto";
  resumeOnDone?: boolean;
  force?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  const mode = opts.mode || "manual";
  const resume = opts.resumeOnDone ?? mode === "auto";
  const resolvedProfile = store.getResolvedProfile();
  const defaultRules = store.getDefaultProfile().rules;

  clearWindowTimer();
  currentAbort?.abort();
  const abort = new AbortController();
  currentAbort = abort;
  const runId = ++currentRunId;
  const active = () => runId === currentRunId && !abort.signal.aborted;
  const guard = () => {
    checkAbort(abort.signal);
    if (runId !== currentRunId) throw new DOMException("已停止", "AbortError");
  };
  const url = location.href;

  store.patch({ phase: "analyzing", errorMsg: "" });
  try {
    const info = await readEpisodeInfo();
    guard();
    if (!info?.cid) throw new Error("无法读取当前视频 cid");
    const { cid, aid, title, cover, danmakuCount, duration, upName, videoDesc, videoTags, videoPart } =
      info;
    void store.rememberVideoProfile(cid, resolvedProfile.id);
    store.resetForEpisode(cid, aid, title, cover, danmakuCount, duration, {
      upName,
      videoDesc,
      videoTags,
      videoPart,
    });
    const effectiveProfile = applyPromptVariables(resolvedProfile, store.getPromptContext());
    store.patch({ mode, phase: "analyzing" });
    store.pushLog(
      `开始分析：${title || "当前视频"}（cid=${cid}，配置：${resolvedProfile.name}）`,
    );

    let cached: VideoAnalysisRecord | null = null;
    if (!opts.force) {
      try {
        cached = await getVideoCache(cid);
      } catch {
        // 缓存不可用时不阻止新分析
      }
      guard();
      if (cached && cached.complete) {
        applyRecordToStore(cached);
        store.pushLog(
          `已复用共享缓存（由「${cached.profileName}」分析，共 ${cached.items.length} 条弹幕）`,
        );
        return { ok: true };
      }
    }

    resolveJevApi(effectiveProfile);
    buildApiHeaders(effectiveProfile);

    if (mode === "auto") {
      await controlPlayback("pause");
      guard();
    }

    // 未完成缓存续跑：避免在全集模式误把半成品当作完成，也避免在动态窗口模式丢弃已分析结果
    if (cached && !cached.complete) {
      const existingDecisions = buildDecisionsMap(cached.items);
      const effectiveDuration = duration || cached.duration;
      const effectiveTitle = title || cached.title || "未命名视频";

      if (effectiveProfile.dynamicWindowSeconds <= 0) {
        const pendingIndices: number[] = [];
        const pendingInputs: { text: string; time: number }[] = [];
        for (let i = 0; i < cached.items.length; i++) {
          const item = cached.items[i];
          if (item.source === "pending") {
            pendingIndices.push(i);
            pendingInputs.push({ text: item.text, time: item.time });
          }
        }
        store.pushLog(
          `检测到未完成缓存，全集模式补齐剩余 ${pendingInputs.length}/${cached.items.length} 条待决策弹幕`,
        );

        let nextItems = [...cached.items];
        let finalStats = cached.stats;
        if (pendingInputs.length > 0) {
          const result = await classifyDanmakuBatch(
            pendingInputs,
            effectiveProfile,
            defaultRules,
            {
              signal: abort.signal,
              existingDecisions,
              onRetry: (batchIndex, { attempt, delayMs, status }) => {
                if (active()) {
                  store.pushLog(
                    `补齐批次 #${batchIndex} HTTP ${status}，等待 ${(delayMs / 1000).toFixed(1)} 秒后重试（${attempt}/2）`,
                  );
                }
              },
              onProgress: (done, total) => {
                if (!active()) return;
                const alreadyDecided = cached!.items.length - pendingInputs.length;
                const allTotal = cached!.items.length;
                store.patch({
                  analyzedCount: alreadyDecided + done,
                  totalCount: allTotal,
                  progress: allTotal ? (alreadyDecided + done) / allTotal : 1,
                });
              },
            },
          );
          guard();
          for (const idx of pendingIndices) {
            const orig = nextItems[idx];
            const dec = result.decisions.get(orig.text.trim());
            if (dec) nextItems[idx] = { text: orig.text, time: orig.time, ...dec };
          }
          finalStats = mergeStats(accFromStats(cached.stats), result.stats, effectiveProfile).stats;
        }

        const now = Date.now();
        store.patch({
          analysisItems: nextItems,
          stats: finalStats,
          analyzedProfileName: resolvedProfile.name,
          analyzedAt: now,
          analysisComplete: true,
          duration: effectiveDuration,
          phase: "done",
          errorMsg: "",
        });
        store.pushLog(
          `全集补齐完成：共 ${nextItems.length} 条弹幕，总请求 ${finalStats.requestCount} 次，费用 ${formatCost(finalStats)}`,
        );

        await putVideoCache({
          version: 2,
          cid,
          aid,
          url: canonicalVideoUrl(url),
          title: effectiveTitle,
          duration: effectiveDuration,
          profileId: resolvedProfile.id,
          profileName: resolvedProfile.name,
          analyzedAt: now,
          complete: true,
          stats: finalStats,
          items: nextItems,
        }).catch(() => undefined);

        guard();
        if (mode === "auto" && resume) await controlPlayback("play");
        return { ok: true };
      }

      // 动态窗口模式下复用未完成缓存并续跑当前窗口
      const winSeconds = effectiveProfile.dynamicWindowSeconds;
      store.pushLog(
        `复用未完成共享缓存（共 ${cached.items.length} 条），按 ${winSeconds} 秒窗口继续增量决策`,
      );
      const { currentTime, duration: liveDuration } = await readPlaybackTime();
      guard();
      const winStart = Math.max(0, currentTime - 2);
      const winEnd = currentTime + winSeconds;
      const selection = selectRangeTargets(cached.items, winStart, winEnd);
      const winCtx: WindowContext = {
        runId,
        cid,
        aid,
        url,
        title: effectiveTitle,
        duration: liveDuration || effectiveDuration,
        sourceComplete: true,
        profile: effectiveProfile,
        signal: abort.signal,
      };

      const passResult = await executeWindowPass({
        ctx: winCtx,
        items: cached.items,
        targetIndices: selection.targetIndices,
        targetInputs: selection.targetInputs,
        winStart,
        winEnd,
        duration: liveDuration || effectiveDuration,
        acc: accFromStats(cached.stats),
        decisions: existingDecisions,
        isInitial: true,
      });
      guard();

      if (!passResult.allComplete) {
        startDynamicWindowScheduler({
          ...winCtx,
          initialAcc: passResult.acc,
          initialDecisions: existingDecisions,
        });
      }

      guard();
      if (mode === "auto" && resume) await controlPlayback("play");
      return { ok: true };
    }

    store.pushLog("正在拉取完整弹幕数据…");
    const source = await fetchAllDanmaku(cid, aid, abort.signal);
    guard();
    store.patch({ totalCount: source.items.length });

    // 情况 A：全集一次性分析
    if (effectiveProfile.dynamicWindowSeconds <= 0) {
      store.pushLog(
        `全集决策模式：每批最多 ${effectiveProfile.batchSize} 条，并发 ${effectiveProfile.concurrency}`,
      );
      const result = await classifyDanmakuBatch(
        source.items,
        effectiveProfile,
        defaultRules,
        {
          signal: abort.signal,
          onDeduplicate: (before, after, aiPending) => {
            if (active()) {
              store.pushLog(
                `去重与规则预筛选：总计 ${before} → 去重 ${after} → 待 AI 决策 ${aiPending} 条`,
              );
            }
          },
          onRetry: (batchIndex, { attempt, delayMs, status }) => {
            if (active()) {
              store.pushLog(
                `批次 #${batchIndex} HTTP ${status}，等待 ${(delayMs / 1000).toFixed(1)} 秒后重试（${attempt}/2）`,
              );
            }
          },
          onBatchComplete: ({
            batchIndex,
            completedBatches,
            totalBatches,
            requestCount,
            done,
            total,
            elapsedMs,
            usage,
          }) => {
            if (active()) {
              store.pushLog(
                `批次 #${batchIndex}：分析 ${requestCount} 条，耗时 ${(elapsedMs / 1000).toFixed(2)} 秒；` +
                  `已完成 ${completedBatches}/${totalBatches} 批，总进度 ${done}/${total}；输入 ${usage.inputTokens} tokens`,
              );
            }
          },
          onProgress: (done, total) => {
            if (!active()) return;
            store.patch({
              analyzedCount: done,
              totalCount: total,
              progress: total ? done / total : 1,
            });
          },
        },
      );
      guard();

      const now = Date.now();
      store.patch({
        analysisItems: result.items,
        stats: result.stats,
        analyzedProfileName: resolvedProfile.name,
        analyzedAt: now,
        analysisComplete: source.complete,
        phase: "done",
        errorMsg: "",
      });

      store.pushLog(
        `分析完成：${result.items.length} 条弹幕（规则屏蔽 ${result.ruleHiddenCount}，规则放行 ${result.ruleShownCount}）；` +
          `请求 ${result.stats.requestCount} 次（重试 ${result.stats.retryCount} 次），输入 ${result.stats.inputTokens} tokens，费用 ${formatCost(result.stats)}`,
      );

      if (source.complete) {
        try {
          await putVideoCache({
            version: 2,
            cid,
            aid,
            url: canonicalVideoUrl(url),
            title: title || "未命名视频",
            duration,
            profileId: resolvedProfile.id,
            profileName: resolvedProfile.name,
            analyzedAt: now,
            complete: true,
            stats: result.stats,
            items: result.items,
          });
        } catch {
          if (active()) store.pushLog("视频缓存保存失败，本次分析结果仍然有效");
        }
      } else {
        store.pushLog("弹幕源不完整，未写入视频缓存");
      }

      guard();
      if (mode === "auto" && resume) await controlPlayback("play");
      return { ok: true };
    }

    // 情况 B：动态窗口决策模式
    const winSeconds = effectiveProfile.dynamicWindowSeconds;
    store.pushLog(`动态决策模式：窗口 ${winSeconds} 秒，按播放进度增量决策`);
    const sorted = [...source.items].sort((a, b) => a.time - b.time);
    const pendingItems: DanmakuDecisionItem[] = sorted.map((item) => ({
      text: item.text,
      time: item.time,
      source: "pending",
    }));

    const { currentTime, duration: liveDuration } = await readPlaybackTime();
    guard();
    const effectiveDuration = liveDuration || duration;
    const winStart = Math.max(0, currentTime - 2);
    const winEnd = currentTime + winSeconds;
    const firstSelection = selectRangeTargets(pendingItems, winStart, winEnd);
    const decisions = new Map<string, DecisionEntry>();
    const winCtx: WindowContext = {
      runId,
      cid,
      aid,
      url,
      title: title || "未命名视频",
      duration: effectiveDuration,
      sourceComplete: source.complete,
      profile: effectiveProfile,
      signal: abort.signal,
    };

    const firstPass = await executeWindowPass({
      ctx: winCtx,
      items: pendingItems,
      targetIndices: firstSelection.targetIndices,
      targetInputs: firstSelection.targetInputs,
      winStart,
      winEnd,
      duration: effectiveDuration,
      acc: accFromStats(),
      decisions,
      isInitial: true,
    });
    guard();

    if (!firstPass.allComplete) {
      startDynamicWindowScheduler({
        ...winCtx,
        initialAcc: firstPass.acc,
        initialDecisions: decisions,
      });
    }

    guard();
    if (mode === "auto" && resume) await controlPlayback("play");
    return { ok: true };
  } catch (error) {
    if (runId !== currentRunId) return { ok: false, error: "已停止或切换视频" };
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof DOMException && error.name === "AbortError") {
      store.patch({
        phase: "idle",
        analysisItems: [],
        progress: 0,
        analyzedCount: 0,
      });
    } else {
      store.pushLog(`出错：${message}`);
      store.patch({ phase: "error", errorMsg: message });
    }
    if (mode === "auto" && resume && active()) await controlPlayback("play");
    return { ok: false, error: message };
  } finally {
    if (currentAbort === abort) currentAbort = null;
  }
}

export async function runOnce(trigger: "manual" | "auto", force = false): Promise<void> {
  await analyzeEpisode({ mode: trigger, resumeOnDone: trigger === "auto", force });
}

export function stop(resumePlayback = true): void {
  clearWindowTimer();
  const running = currentAbort !== null;
  currentAbort?.abort();
  currentAbort = null;
  currentRunId++;
  if (running) {
    store.patch({
      phase: "idle",
      analysisItems: [],
      progress: 0,
      analyzedCount: 0,
      totalCount: 0,
      errorMsg: "",
    });
    store.pushLog("已停止分析");
    if (resumePlayback && store.get().mode === "auto") void controlPlayback("play");
  }
}
