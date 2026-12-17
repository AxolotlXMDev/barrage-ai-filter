import type {
  AnalysisStats,
  DanmakuDecisionItem,
  DanmakuSource,
  VideoAnalysisRecord,
  VideoCacheSummary,
} from "../core/types";
import type {
  ErrorPayload,
  VideoCacheClearPayload,
  VideoCacheExportAllPayload,
  VideoCacheGetPayload,
  VideoCacheListPayload,
} from "./messages";

export function canonicalVideoUrl(url: string): string {
  const parsed = new URL(url);
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export function videoNavigationKey(url: string): string {
  const parsed = new URL(url);
  const part = Math.max(1, Number(parsed.searchParams.get("p")) || 1);
  return `${canonicalVideoUrl(url)}?p=${part}`;
}

const VALID_SOURCES = new Set<DanmakuSource>([
  "ai",
  "rule-hide",
  "rule-show",
  "pending",
]);

function validItem(item: unknown): item is DanmakuDecisionItem {
  if (!item || typeof item !== "object") return false;
  const entry = item as DanmakuDecisionItem;
  if (typeof entry.text !== "string") return false;
  if (typeof entry.time !== "number" || !Number.isFinite(entry.time) || entry.time < 0) {
    return false;
  }
  if (!VALID_SOURCES.has(entry.source)) return false;
  if (entry.source === "ai") {
    if (
      typeof entry.probability !== "number" ||
      !Number.isFinite(entry.probability) ||
      entry.probability < 0 ||
      entry.probability > 1
    ) {
      return false;
    }
  }
  return true;
}

function validStats(stats: unknown): stats is AnalysisStats {
  if (!stats || typeof stats !== "object") return false;
  const s = stats as AnalysisStats;
  return (
    typeof s.requestCount === "number" &&
    Number.isFinite(s.requestCount) &&
    s.requestCount >= 0 &&
    typeof s.retryCount === "number" &&
    Number.isFinite(s.retryCount) &&
    s.retryCount >= 0 &&
    typeof s.inputTokens === "number" &&
    Number.isFinite(s.inputTokens) &&
    s.inputTokens >= 0 &&
    (s.currency === "CNY" || s.currency === "USD") &&
    (s.costSource === "api" || s.costSource === "estimated" || s.costSource === "none")
  );
}

export function validVideoRecord(value: unknown): value is VideoAnalysisRecord {
  const record = value as VideoAnalysisRecord | null;
  return (
    !!record &&
    record.version === 2 &&
    Number.isSafeInteger(record.cid) &&
    record.cid > 0 &&
    typeof record.aid === "number" &&
    Number.isFinite(record.aid) &&
    typeof record.url === "string" &&
    typeof record.title === "string" &&
    typeof record.duration === "number" &&
    Number.isFinite(record.duration) &&
    record.duration >= 0 &&
    typeof record.profileId === "string" &&
    typeof record.profileName === "string" &&
    typeof record.analyzedAt === "number" &&
    Number.isFinite(record.analyzedAt) &&
    typeof record.complete === "boolean" &&
    validStats(record.stats) &&
    Array.isArray(record.items) &&
    record.items.every(validItem)
  );
}

export function validVideoSummary(value: unknown): value is VideoCacheSummary {
  const s = value as VideoCacheSummary | null;
  return (
    !!s &&
    Number.isSafeInteger(s.cid) &&
    s.cid > 0 &&
    typeof s.aid === "number" &&
    Number.isFinite(s.aid) &&
    typeof s.url === "string" &&
    typeof s.title === "string" &&
    typeof s.duration === "number" &&
    Number.isFinite(s.duration) &&
    s.duration >= 0 &&
    typeof s.profileId === "string" &&
    typeof s.profileName === "string" &&
    typeof s.analyzedAt === "number" &&
    Number.isFinite(s.analyzedAt) &&
    typeof s.complete === "boolean" &&
    typeof s.totalItems === "number" &&
    Number.isFinite(s.totalItems) &&
    s.totalItems >= 0 &&
    validStats(s.stats)
  );
}

export function toVideoCacheSummary(record: VideoAnalysisRecord): VideoCacheSummary {
  return {
    cid: record.cid,
    aid: record.aid,
    url: record.url,
    title: record.title,
    duration: record.duration,
    profileId: record.profileId,
    profileName: record.profileName,
    analyzedAt: record.analyzedAt,
    complete: record.complete,
    totalItems: record.items.length,
    stats: record.stats,
  };
}

function checked<T extends { ok: boolean }>(payload: T | ErrorPayload): T {
  if (!payload.ok) throw new Error((payload as ErrorPayload).errorMessage);
  return payload as T;
}

export async function getVideoCache(cid: number): Promise<VideoAnalysisRecord | null> {
  const payload = checked<VideoCacheGetPayload>(
    await chrome.runtime.sendMessage({ type: "video-cache-get", cid }),
  );
  return payload.record;
}

export async function putVideoCache(record: VideoAnalysisRecord): Promise<void> {
  checked(await chrome.runtime.sendMessage({ type: "video-cache-put", record }));
}

export async function bulkPutVideoCache(records: VideoAnalysisRecord[]): Promise<number> {
  const payload = checked<{ ok: true; count: number }>(
    await chrome.runtime.sendMessage({ type: "video-cache-bulk-put", records }),
  );
  return payload.count;
}

export async function deleteVideoCache(cid: number): Promise<void> {
  checked(await chrome.runtime.sendMessage({ type: "video-cache-delete", cid }));
}

export async function listVideoCacheSummaries(): Promise<VideoCacheSummary[]> {
  const payload = checked<VideoCacheListPayload>(
    await chrome.runtime.sendMessage({ type: "video-cache-list" }),
  );
  return payload.summaries;
}

export async function exportAllVideoCaches(): Promise<VideoAnalysisRecord[]> {
  const payload = checked<VideoCacheExportAllPayload>(
    await chrome.runtime.sendMessage({ type: "video-cache-export-all" }),
  );
  return payload.records;
}

export async function clearVideoCache(): Promise<number> {
  const payload = checked<VideoCacheClearPayload>(
    await chrome.runtime.sendMessage({ type: "video-cache-clear" }),
  );
  return payload.count;
}

export type VideoResultsExportPayload = {
  format: "barrage-ai-filter-results";
  version: 2;
  exportedAt: number;
  records: VideoAnalysisRecord[];
};

export function exportVideoResultsToJson(records: VideoAnalysisRecord[]): string {
  const payload: VideoResultsExportPayload = {
    format: "barrage-ai-filter-results",
    version: 2,
    exportedAt: Date.now(),
    records,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedVideoResults(jsonText: string): VideoAnalysisRecord[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("分析结果 JSON 格式无效");
  }

  let rawList: unknown[];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.records)) {
      rawList = obj.records;
    } else if (typeof obj.cid === "number") {
      rawList = [obj];
    } else {
      throw new Error("未找到有效的视频分析结果");
    }
  } else {
    throw new Error("分析结果内容必须是 JSON 对象或数组");
  }

  if (rawList.length === 0) throw new Error("导入的分析结果为空");
  const valid: VideoAnalysisRecord[] = [];
  for (const item of rawList) {
    if (!validVideoRecord(item)) {
      throw new Error("导入的分析结果中存在格式无效的视频记录");
    }
    valid.push(item);
  }
  return valid;
}
