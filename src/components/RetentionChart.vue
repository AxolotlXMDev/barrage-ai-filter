<script setup lang="ts">
import { computed, ref } from "vue";
import { buildRetentionSeries, formatDuration, type RetentionBucket } from "../core/chart";
import type { DanmakuDecisionItem } from "../core/types";

const props = defineProps<{
  items: DanmakuDecisionItem[];
  duration: number;
  threshold: number;
  enabled: boolean;
}>();

const emit = defineEmits<{
  seek: [seconds: number];
  detail: [];
}>();

const W = 340;
const H = 108;
const PAD_L = 34;
const PAD_R = 10;
const PAD_T = 10;
const PAD_B = 20;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

const buckets = computed(() =>
  buildRetentionSeries(props.items, props.duration, props.threshold, props.enabled, 48),
);

const totalDuration = computed(() => {
  const last = buckets.value[buckets.value.length - 1];
  return last ? last.endSec : 0;
});

function pointX(index: number, count: number): number {
  if (count <= 1) return PAD_L;
  return PAD_L + (index / (count - 1)) * PLOT_W;
}

function pointY(percent: number): number {
  const clamped = Math.min(100, Math.max(0, percent));
  return PAD_T + ((100 - clamped) / 100) * PLOT_H;
}

const linePoints = computed(() => {
  const list = buckets.value;
  return list
    .map((b, i) => `${pointX(i, list.length).toFixed(1)},${pointY(b.keptPercent).toFixed(1)}`)
    .join(" ");
});

const areaPath = computed(() => {
  const list = buckets.value;
  if (!list.length) return "";
  const pts = list.map(
    (b, i) => `${pointX(i, list.length).toFixed(1)},${pointY(b.keptPercent).toFixed(1)}`,
  );
  const firstX = pointX(0, list.length).toFixed(1);
  const lastX = pointX(list.length - 1, list.length).toFixed(1);
  const baseY = (PAD_T + PLOT_H).toFixed(1);
  return `M ${firstX},${baseY} L ${pts.join(" L ")} L ${lastX},${baseY} Z`;
});

const hoverIndex = ref<number | null>(null);
const hoveredBucket = computed<RetentionBucket | null>(() =>
  hoverIndex.value !== null ? buckets.value[hoverIndex.value] ?? null : null,
);

function onMouseMove(e: MouseEvent) {
  const svg = e.currentTarget as SVGSVGElement;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return;
  const relX = ((e.clientX - rect.left) / rect.width) * W;
  const ratio = Math.min(1, Math.max(0, (relX - PAD_L) / PLOT_W));
  hoverIndex.value = Math.min(
    buckets.value.length - 1,
    Math.max(0, Math.round(ratio * (buckets.value.length - 1))),
  );
}

function onMouseLeave() {
  hoverIndex.value = null;
}

function onClick() {
  if (hoveredBucket.value) {
    emit("seek", Math.floor(hoveredBucket.value.startSec));
  }
}
</script>

<template>
  <section class="retention-panel" aria-label="时长与未被屏蔽弹幕百分比图">
    <div class="retention-heading">
      <div class="chart-title">
        <span>弹幕保留率（时长 - 未屏蔽 %）</span>
        <button
          class="chart-detail"
          title="查看弹幕明细"
          aria-label="查看弹幕明细"
          @click="emit('detail')"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
          </svg>
        </button>
      </div>
      <span class="chart-sub" v-if="hoveredBucket">
        {{ formatDuration(hoveredBucket.startSec) }} · {{ hoveredBucket.keptPercent.toFixed(0) }}%
      </span>
      <span class="chart-sub" v-else>点击跳转时间</span>
    </div>

    <div class="chart-wrap">
      <svg
        class="xy-svg"
        :viewBox="`0 0 ${W} ${H}`"
        preserveAspectRatio="none"
        @mousemove="onMouseMove"
        @mouseleave="onMouseLeave"
        @click="onClick"
      >
        <defs>
          <linearGradient id="baf-area-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#00a1d6" stop-opacity="0.28" />
            <stop offset="100%" stop-color="#00a1d6" stop-opacity="0.03" />
          </linearGradient>
        </defs>

        <!-- Y 轴网格线 -->
        <line :x1="PAD_L" :y1="pointY(100)" :x2="W - PAD_R" :y2="pointY(100)" class="grid-line" />
        <line :x1="PAD_L" :y1="pointY(50)" :x2="W - PAD_R" :y2="pointY(50)" class="grid-line" />
        <line :x1="PAD_L" :y1="pointY(0)" :x2="W - PAD_R" :y2="pointY(0)" class="axis-line" />

        <!-- Y 轴标签 -->
        <text :x="PAD_L - 4" :y="pointY(100) + 3" class="axis-text" text-anchor="end">100%</text>
        <text :x="PAD_L - 4" :y="pointY(50) + 3" class="axis-text" text-anchor="end">50%</text>
        <text :x="PAD_L - 4" :y="pointY(0) + 3" class="axis-text" text-anchor="end">0%</text>

        <!-- 面积与折线 -->
        <path v-if="areaPath" :d="areaPath" fill="url(#baf-area-grad)" />
        <polyline
          v-if="linePoints"
          :points="linePoints"
          fill="none"
          stroke="#00a1d6"
          stroke-width="1.6"
          stroke-linejoin="round"
          stroke-linecap="round"
        />

        <!-- 悬浮指示线与圆点 -->
        <g v-if="hoveredBucket && hoverIndex !== null">
          <line
            :x1="pointX(hoverIndex, buckets.length)"
            :y1="PAD_T"
            :x2="pointX(hoverIndex, buckets.length)"
            :y2="PAD_T + PLOT_H"
            stroke="#00a1d6"
            stroke-width="1"
            stroke-dasharray="2 2"
          />
          <circle
            :cx="pointX(hoverIndex, buckets.length)"
            :cy="pointY(hoveredBucket.keptPercent)"
            r="3"
            fill="#00a1d6"
            stroke="#fff"
            stroke-width="1.2"
          />
        </g>

        <!-- X 轴时间刻度 -->
        <text :x="PAD_L" :y="H - 3" class="axis-text" text-anchor="start">00:00</text>
        <text :x="PAD_L + PLOT_W / 2" :y="H - 3" class="axis-text" text-anchor="middle">
          {{ formatDuration(totalDuration / 2) }}
        </text>
        <text :x="W - PAD_R" :y="H - 3" class="axis-text" text-anchor="end">
          {{ formatDuration(totalDuration) }}
        </text>
      </svg>

      <div v-if="hoveredBucket" class="chart-tooltip">
        <div>
          {{ formatDuration(hoveredBucket.startSec) }} – {{ formatDuration(hoveredBucket.endSec) }}
        </div>
        <div>
          保留 {{ hoveredBucket.kept }} / {{ hoveredBucket.total }}（{{ hoveredBucket.keptPercent.toFixed(1) }}%）
          <span v-if="hoveredBucket.hidden">· 屏蔽 {{ hoveredBucket.hidden }}</span>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.retention-panel {
  margin: 0 0 12px;
  padding: 10px 12px;
  border: 1px solid #ebeef3;
  border-radius: 10px;
  background: #fafbfd;
}
.retention-heading {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 6px;
  font-size: 13px;
  color: #5b6472;
}
.chart-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 500;
}
.chart-detail {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid #e4e7ec;
  border-radius: 5px;
  padding: 0;
  background: #ffffff;
  color: #5b6472;
  cursor: pointer;
}
.chart-detail:hover {
  background: #f0f4f8;
  color: #1f2329;
}
.chart-sub {
  font-size: 12px;
  color: #8a919f;
  font-variant-numeric: tabular-nums;
}
.chart-wrap {
  position: relative;
}
.xy-svg {
  display: block;
  width: 100%;
  height: 120px;
  cursor: pointer;
}
.grid-line {
  stroke: #e7ebf1;
  stroke-width: 0.7;
  stroke-dasharray: 2 2;
}
.axis-line {
  stroke: #d4dbe4;
  stroke-width: 1;
}
.axis-text {
  fill: #8a919f;
  font-size: 9.5px;
  font-variant-numeric: tabular-nums;
}
.chart-tooltip {
  margin-top: 4px;
  padding: 5px 9px;
  border-radius: 6px;
  background: #1f2329;
  color: #fff;
  font-size: 12px;
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}
</style>
