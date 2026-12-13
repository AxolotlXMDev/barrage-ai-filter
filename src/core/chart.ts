import type { DanmakuDecisionItem } from "./types";

export type RetentionBucket = {
  index: number;
  startSec: number;
  endSec: number;
  total: number;
  hidden: number;
  kept: number;
  pending: number;
  keptPercent: number;
};

export function isItemHidden(
  item: DanmakuDecisionItem,
  threshold: number,
  interceptEnabled: boolean,
): boolean {
  if (!interceptEnabled) return false;
  if (item.source === "rule-hide") return true;
  if (item.source === "rule-show" || item.source === "pending") return false;
  return (item.probability ?? 0) >= threshold;
}

export function buildRetentionSeries(
  items: DanmakuDecisionItem[],
  durationSeconds: number,
  threshold: number,
  interceptEnabled = true,
  bucketCount = 48,
): RetentionBucket[] {
  const safeCount = Math.max(1, Math.floor(bucketCount));
  let maxItemTime = 0;
  for (const item of items) {
    if (Number.isFinite(item.time) && item.time > maxItemTime) {
      maxItemTime = item.time;
    }
  }
  const totalDuration = Math.max(
    Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0,
    maxItemTime,
    1,
  );
  const step = totalDuration / safeCount;

  const buckets: RetentionBucket[] = Array.from({ length: safeCount }, (_, index) => ({
    index,
    startSec: index * step,
    endSec: index === safeCount - 1 ? totalDuration : (index + 1) * step,
    total: 0,
    hidden: 0,
    kept: 0,
    pending: 0,
    keptPercent: 100,
  }));

  for (const item of items) {
    const t = Number.isFinite(item.time) ? Math.max(0, item.time) : 0;
    const rawIndex = Math.floor(t / step);
    const idx = Math.min(safeCount - 1, Math.max(0, rawIndex));
    const bucket = buckets[idx];
    bucket.total++;
    if (item.source === "pending") {
      bucket.pending++;
      bucket.kept++;
    } else if (isItemHidden(item, threshold, interceptEnabled)) {
      bucket.hidden++;
    } else {
      bucket.kept++;
    }
  }

  for (const bucket of buckets) {
    bucket.keptPercent =
      bucket.total === 0 ? 100 : ((bucket.total - bucket.hidden) / bucket.total) * 100;
  }

  return buckets;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const whole = Math.floor(seconds);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const s = whole % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export type DedupedDanmakuItem = DanmakuDecisionItem & {
  count: number;
};

export function dedupeDanmakuItems(items: DanmakuDecisionItem[]): DedupedDanmakuItem[] {
  const map = new Map<string, DedupedDanmakuItem>();
  for (const item of items) {
    const key = item.text.trim();
    const existing = map.get(key);
    if (!existing) {
      map.set(key, { ...item, count: 1 });
    } else {
      existing.count++;
      if (item.time < existing.time) {
        existing.time = item.time;
      }
      if (existing.source === "pending" && item.source !== "pending") {
        existing.source = item.source;
        existing.probability = item.probability;
      }
    }
  }
  return Array.from(map.values());
}

export type ThresholdBin = {
  index: number;
  start: number;
  end: number;
  center: number;
  count: number;
  percent: number;
};

export function buildThresholdDistribution(
  items: DanmakuDecisionItem[],
  binCount = 10,
): ThresholdBin[] {
  const safeBins = Math.max(1, Math.floor(binCount));
  const bins: ThresholdBin[] = Array.from({ length: safeBins }, (_, index) => ({
    index,
    start: Number((index / safeBins).toFixed(2)),
    end: Number(((index + 1) / safeBins).toFixed(2)),
    center: Number(((index + 0.5) / safeBins).toFixed(3)),
    count: 0,
    percent: 0,
  }));

  let aiTotal = 0;
  for (const item of items) {
    if (item.source !== "ai" || typeof item.probability !== "number" || !Number.isFinite(item.probability)) {
      continue;
    }
    const prob = Math.min(1, Math.max(0, item.probability));
    const idx = Math.min(safeBins - 1, Math.max(0, Math.floor(prob * safeBins)));
    bins[idx].count++;
    aiTotal++;
  }

  if (aiTotal > 0) {
    for (const bin of bins) {
      bin.percent = (bin.count / aiTotal) * 100;
    }
  }

  return bins;
}
