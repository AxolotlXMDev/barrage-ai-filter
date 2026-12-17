import { finalizeStats } from "../core/cost";
import { DEFAULT_PROFILE_ID } from "../core/profiles";
import { applyPromptVariables, type PromptVideoContext } from "../core/prompt-vars";
import { compileRules, evaluateCompiledRules } from "../core/rules";
import type {
  AnalysisStats,
  DanmakuDecisionItem,
  DanmakuSource,
  FilterRule,
  ResolvedProfile,
} from "../core/types";
import { normalizeBatchSize, normalizeConcurrency } from "./api-config";
import {
  checkAbort,
  createDecisionBatches,
  JevHttpError,
  requestDecisions,
  type JevUsage,
  type RetryInfo,
} from "./jev";

export type DanmakuInput = { text: string; time: number };
export type DecisionEntry = { source: DanmakuSource; probability?: number };

export type BatchProgress = {
  batchIndex: number;
  completedBatches: number;
  totalBatches: number;
  requestCount: number;
  done: number;
  total: number;
  elapsedMs: number;
  usage: JevUsage;
};

export type ClassifyBatchResult = {
  items: DanmakuDecisionItem[];
  stats: AnalysisStats;
  decisions: Map<string, DecisionEntry>;
  ruleHiddenCount: number;
  ruleShownCount: number;
  aiUniqueCount: number;
};

export async function classifyDanmakuBatch(
  entries: DanmakuInput[],
  profile: ResolvedProfile,
  defaultRules: FilterRule[],
  opts: {
    signal?: AbortSignal;
    existingDecisions?: Map<string, DecisionEntry>;
    onDeduplicate?: (before: number, after: number, aiPending: number) => void;
    onProgress?: (done: number, total: number, items?: DanmakuDecisionItem[]) => void;
    onBatchComplete?: (info: BatchProgress) => void;
    onRetry?: (batchIndex: number, info: RetryInfo) => void;
  } = {},
): Promise<ClassifyBatchResult> {
  checkAbort(opts.signal);
  const sorted = [...entries].sort((a, b) => a.time - b.time);
  const occurrences = new Map<string, DanmakuInput[]>();
  for (const entry of sorted) {
    const key = entry.text.trim();
    const group = occurrences.get(key) ?? [];
    group.push(entry);
    occurrences.set(key, group);
  }

  const decisions = new Map<string, DecisionEntry>();
  const aiTexts: string[] = [];
  const isDefault = profile.id === DEFAULT_PROFILE_ID;
  const compiledDefaultRules = compileRules(defaultRules);
  const compiledActiveRules = isDefault ? [] : compileRules(profile.rules);
  let ruleHiddenCount = 0;
  let ruleShownCount = 0;
  let immediateDone = 0;
  const immediateItems: DanmakuDecisionItem[] = [];

  for (const [text, group] of occurrences) {
    if (!text) {
      const dec: DecisionEntry = { source: "rule-show" };
      decisions.set(text, dec);
      for (const item of group) immediateItems.push({ ...item, ...dec });
      immediateDone += group.length;
      continue;
    }

    const existing = opts.existingDecisions?.get(text);
    if (existing && existing.source !== "pending") {
      decisions.set(text, existing);
      for (const item of group) immediateItems.push({ ...item, ...existing });
      immediateDone += group.length;
      continue;
    }

    const ruleRes = evaluateCompiledRules(
      text,
      compiledDefaultRules,
      compiledActiveRules,
      isDefault,
    );
    if (ruleRes.action === "force_hide") {
      const dec: DecisionEntry = { source: "rule-hide" };
      decisions.set(text, dec);
      ruleHiddenCount += group.length;
      for (const item of group) immediateItems.push({ ...item, ...dec });
      immediateDone += group.length;
    } else if (ruleRes.action === "force_show") {
      const dec: DecisionEntry = { source: "rule-show" };
      decisions.set(text, dec);
      ruleShownCount += group.length;
      for (const item of group) immediateItems.push({ ...item, ...dec });
      immediateDone += group.length;
    } else {
      aiTexts.push(text);
    }
  }

  opts.onDeduplicate?.(sorted.length, occurrences.size, aiTexts.length);
  let done = immediateDone;
  if (immediateItems.length) {
    opts.onProgress?.(done, sorted.length, immediateItems);
  }

  const batches = createDecisionBatches(
    aiTexts,
    normalizeBatchSize(profile.batchSize),
    profile.systemPrompt,
    profile.question,
  );

  let nextBatch = 0;
  let completedBatches = 0;
  let requestCount = 0;
  let retryCount = 0;
  let inputTokens = 0;
  let apiCostSum: number | null = batches.length > 0 ? 0 : null;

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  if (opts.signal?.aborted) controller.abort();
  let failure: unknown;
  let failed = false;

  async function worker() {
    try {
      while (nextBatch < batches.length) {
        checkAbort(controller.signal);
        const index = nextBatch++;
        const batch = batches[index];
        const result = await requestDecisions(batch, profile, {
          signal: controller.signal,
          onRetry: (info) => {
            if (!controller.signal.aborted) opts.onRetry?.(index + 1, info);
          },
        });
        checkAbort(controller.signal);
        const expanded: DanmakuDecisionItem[] = [];
        for (const item of result.items) {
          const dec: DecisionEntry = { source: "ai", probability: item.probability };
          decisions.set(item.text, dec);
          for (const occ of occurrences.get(item.text) ?? []) {
            expanded.push({ ...occ, ...dec });
          }
        }
        done += expanded.length;
        completedBatches++;
        requestCount += result.requestCount;
        retryCount += result.retryCount;
        inputTokens += result.usage.inputTokens;
        apiCostSum =
          apiCostSum !== null && result.usage.cost !== null
            ? apiCostSum + result.usage.cost
            : null;
        opts.onProgress?.(done, sorted.length, expanded);
        opts.onBatchComplete?.({
          batchIndex: index + 1,
          completedBatches,
          totalBatches: batches.length,
          requestCount: batch.length,
          done,
          total: sorted.length,
          elapsedMs: result.elapsedMs,
          usage: result.usage,
        });
      }
    } catch (error) {
      if (!failed) {
        failed = true;
        failure = error;
      }
      controller.abort();
    }
  }

  try {
    if (batches.length > 0) {
      await Promise.all(
        Array.from(
          { length: Math.min(normalizeConcurrency(profile.concurrency), batches.length) },
          worker,
        ),
      );
      checkAbort(opts.signal);
      if (failed) throw failure;
    }

    const items: DanmakuDecisionItem[] = sorted.map((entry) => {
      const dec = decisions.get(entry.text.trim()) ?? { source: "rule-show" as const };
      return { ...entry, ...dec };
    });

    return {
      items,
      stats: finalizeStats(
        { requestCount, retryCount, inputTokens, apiCostUsd: apiCostSum },
        profile.inputPricePerMillion,
        profile.currency,
      ),
      decisions,
      ruleHiddenCount,
      ruleShownCount,
      aiUniqueCount: aiTexts.length,
    };
  } finally {
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

export type ApiTestResult =
  | { ok: true; elapsedMs: number; probability: number; apiCostUsd: number | null }
  | { ok: false; code: string; message: string };

export async function testApi(
  profile: ResolvedProfile,
  ctx?: PromptVideoContext,
): Promise<ApiTestResult> {
  try {
    const rendered = applyPromptVariables(profile, ctx);
    const result = await requestDecisions(
      ["这是一条用于测试接口连通性的弹幕"],
      rendered,
    );
    return {
      ok: true,
      elapsedMs: result.elapsedMs,
      probability: result.items[0].probability,
      apiCostUsd: result.usage.cost,
    };
  } catch (error) {
    return {
      ok: false,
      code: error instanceof JevHttpError ? String(error.status) : "Error",
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
