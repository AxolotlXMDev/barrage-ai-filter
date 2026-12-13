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
