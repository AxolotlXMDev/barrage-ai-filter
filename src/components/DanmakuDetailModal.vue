<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import {
  dedupeDanmakuItems,
  formatDuration,
  isItemHidden,
  type DedupedDanmakuItem,
} from "../core/chart";
import type { DanmakuDecisionItem } from "../core/types";
import { readPlaybackTime } from "../services/state";

const props = defineProps<{
  open: boolean;
  items: DanmakuDecisionItem[];
  threshold: number;
  interceptEnabled: boolean;
}>();

const emit = defineEmits<{
  close: [];
  seek: [seconds: number];
}>();

type FilterTab =
  | "all"
  | "hidden"
  | "rule-hide"
  | "rule-show"
  | "ai-hide"
  | "ai-show"
  | "pending";
type SortOrder = "time-asc" | "time-desc" | "prob-desc" | "prob-asc";

const filterTab = ref<FilterTab>("all");
const sortOrder = ref<SortOrder>("time-asc");
const searchQuery = ref("");

const ROW_HEIGHT = 36;
const OVERSCAN = 10;
const listBodyRef = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(400);
const currentTimeSec = ref<number | null>(null);
const highlightedIndex = ref<number | null>(null);
let skipResetScroll = false;

const dedupedItems = computed<DedupedDanmakuItem[]>(() => dedupeDanmakuItems(props.items));

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = dedupedItems.value.filter((item) => {
    if (q && !item.text.toLowerCase().includes(q)) return false;
    if (filterTab.value === "hidden") {
      return isItemHidden(item, props.threshold, props.interceptEnabled);
    }
    if (filterTab.value === "rule-hide") return item.source === "rule-hide";
    if (filterTab.value === "rule-show") return item.source === "rule-show";
    if (filterTab.value === "ai-hide") {
      return item.source === "ai" && isItemHidden(item, props.threshold, props.interceptEnabled);
    }
    if (filterTab.value === "ai-show") {
      return item.source === "ai" && !isItemHidden(item, props.threshold, props.interceptEnabled);
    }
    if (filterTab.value === "pending") return item.source === "pending";
    return true;
  });

  return [...list].sort((a, b) => {
    if (sortOrder.value === "time-asc") return a.time - b.time;
    if (sortOrder.value === "time-desc") return b.time - a.time;
    const pa = a.probability ?? (a.source === "rule-hide" ? 1 : -1);
    const pb = b.probability ?? (b.source === "rule-hide" ? 1 : -1);
    return sortOrder.value === "prob-desc" ? pb - pa || a.time - b.time : pa - pb || a.time - b.time;
  });
});

const totalHeight = computed(() => filteredItems.value.length * ROW_HEIGHT);
const startIndex = computed(() =>
  Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN),
);
const endIndex = computed(() =>
  Math.min(
    filteredItems.value.length,
    Math.ceil((scrollTop.value + viewportHeight.value) / ROW_HEIGHT) + OVERSCAN,
  ),
);
const visibleItems = computed(() =>
  filteredItems.value.slice(startIndex.value, endIndex.value),
);
const offsetY = computed(() => startIndex.value * ROW_HEIGHT);

function onListScroll(e: Event) {
  const el = e.currentTarget as HTMLElement | null;
  if (!el) return;
  scrollTop.value = el.scrollTop;
  if (el.clientHeight > 0) viewportHeight.value = el.clientHeight;
}

function findNearestIndex(list: DedupedDanmakuItem[], targetSec: number): number {
  if (!list.length) return -1;
  if (sortOrder.value === "time-asc") {
    const idx = list.findIndex((item) => item.time >= targetSec);
    return idx === -1 ? list.length - 1 : idx;
  }
  if (sortOrder.value === "time-desc") {
    const idx = list.findIndex((item) => item.time <= targetSec);
    return idx === -1 ? list.length - 1 : idx;
  }
  let bestIdx = 0;
  let bestDiff = Math.abs(list[0].time - targetSec);
  for (let i = 1; i < list.length; i++) {
    const diff = Math.abs(list[i].time - targetSec);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i;
    }
  }
  return bestIdx;
}

async function scrollToCurrentTime() {
  try {
    const { currentTime } = await readPlaybackTime();
    currentTimeSec.value = currentTime;
  } catch {
    currentTimeSec.value = currentTimeSec.value ?? 0;
  }
  await nextTick();
  const el = listBodyRef.value;
  if (!el) return;
  const vh = el.clientHeight || 400;
  viewportHeight.value = vh;
  const idx = findNearestIndex(filteredItems.value, currentTimeSec.value ?? 0);
  if (idx < 0) {
    highlightedIndex.value = null;
    el.scrollTop = 0;
    scrollTop.value = 0;
    return;
  }
  highlightedIndex.value = idx;
  const targetTop = Math.max(0, idx * ROW_HEIGHT - vh / 3);
  el.scrollTop = targetTop;
  scrollTop.value = el.scrollTop;
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    skipResetScroll = true;
    void scrollToCurrentTime().finally(() => {
      skipResetScroll = false;
    });
  },
);

watch([filterTab, searchQuery, sortOrder], () => {
  if (skipResetScroll) return;
  highlightedIndex.value = null;
  if (listBodyRef.value) {
    listBodyRef.value.scrollTop = 0;
  }
  scrollTop.value = 0;
});

function badgeLabel(item: DanmakuDecisionItem): string {
  if (item.source === "rule-hide") return "规则屏蔽";
  if (item.source === "rule-show") return "规则放行";
  if (item.source === "pending") return "待决策";
  return `${((item.probability ?? 0) * 100).toFixed(0)}%`;
}

function badgeClass(item: DanmakuDecisionItem): string {
  if (item.source === "rule-hide") return "badge-hide";
  if (item.source === "rule-show") return "badge-show";
  if (item.source === "pending") return "badge-pending";
  return isItemHidden(item, props.threshold, props.interceptEnabled)
    ? "badge-hide"
    : "badge-show";
}
</script>

<template>
  <div v-if="open" class="baf-modal-backdrop" @click.self="emit('close')">
    <div class="baf-detail-modal" role="dialog" aria-label="弹幕决策明细">
      <header class="modal-header">
        <h3>弹幕决策明细（{{ filteredItems.length }} / {{ dedupedItems.length }}）</h3>
        <button class="icon-btn" @click="emit('close')" aria-label="关闭">✕</button>
      </header>

      <div class="toolbar">
        <div class="tabs">
          <button :class="{ active: filterTab === 'all' }" @click="filterTab = 'all'">全部</button>
          <button
            class="tab-red"
            :class="{ active: filterTab === 'hidden' }"
            @click="filterTab = 'hidden'"
          >
            已屏蔽
          </button>
          <span class="tab-divider" aria-hidden="true"></span>
          <button
            class="tab-red"
            :class="{ active: filterTab === 'rule-hide' }"
            @click="filterTab = 'rule-hide'"
          >
            规则屏蔽
          </button>
          <button
            class="tab-green"
            :class="{ active: filterTab === 'rule-show' }"
            @click="filterTab = 'rule-show'"
          >
            规则放行
          </button>
          <span class="tab-divider" aria-hidden="true"></span>
          <button
            class="tab-red"
            :class="{ active: filterTab === 'ai-hide' }"
            @click="filterTab = 'ai-hide'"
          >
            决策屏蔽
          </button>
          <button
            class="tab-green"
            :class="{ active: filterTab === 'ai-show' }"
            @click="filterTab = 'ai-show'"
          >
            决策放行
          </button>
          <button
            class="tab-yellow"
            :class="{ active: filterTab === 'pending' }"
            @click="filterTab = 'pending'"
          >
            待决策
          </button>
        </div>
        <div class="controls">
          <input
            v-model="searchQuery"
            type="text"
            class="search-input"
            placeholder="搜索弹幕内容…"
          />
          <select v-model="sortOrder" class="sort-select">
            <option value="time-asc">时间升序</option>
            <option value="time-desc">时间降序</option>
            <option value="prob-desc">风险从高到低</option>
            <option value="prob-asc">风险从低到高</option>
          </select>
          <button
            type="button"
            class="locate-btn"
            @click="scrollToCurrentTime"
            title="滚动到当前播放时间"
          >
            定位当前
          </button>
        </div>
      </div>

      <div ref="listBodyRef" class="list-body" @scroll="onListScroll">
        <div v-if="!filteredItems.length" class="empty-tip">暂无符合条件的弹幕</div>
        <div
          v-else
          class="virtual-spacer"
          :style="{ height: `${totalHeight}px`, position: 'relative' }"
        >
          <div
            class="virtual-window"
            :style="{ transform: `translateY(${offsetY}px)` }"
          >
            <div
              v-for="(item, localIdx) in visibleItems"
              :key="`${startIndex + localIdx}-${item.time}-${item.text}`"
              class="dm-row"
              :class="{ 'is-current': highlightedIndex === startIndex + localIdx }"
            >
              <button class="time-link" @click="emit('seek', item.time)" title="跳转到此时间">
                {{ formatDuration(item.time) }}
              </button>
              <span class="dm-text" :title="item.text">{{ item.text }}</span>
              <span v-if="item.count > 1" class="dup-count">×{{ item.count }}</span>
              <span class="badge" :class="badgeClass(item)">{{ badgeLabel(item) }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.baf-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  z-index: 2147483645;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.baf-detail-modal {
  width: min(640px, 94vw);
  max-height: 82vh;
  background: #ffffff;
  border-radius: 14px;
  box-shadow: 0 20px 50px rgba(0, 0, 0, 0.25);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #1f2329;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 14px 18px;
  border-bottom: 1px solid #ebeef3;
}
.modal-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.icon-btn {
  border: none;
  background: transparent;
  font-size: 16px;
  color: #8a919f;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 6px;
}
.icon-btn:hover {
  background: #f2f4f7;
  color: #1f2329;
}
.toolbar {
  padding: 10px 18px;
  border-bottom: 1px solid #f0f2f5;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tabs {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.tab-divider {
  width: 1px;
  height: 16px;
  background: #d9dee6;
  margin: 0 2px;
  align-self: center;
}
.tabs button {
  border: 1px solid #e4e7ec;
  background: #fff;
  color: #5b6472;
  font-size: 12px;
  padding: 4px 10px;
  border-radius: 999px;
  cursor: pointer;
}
.tabs button.active {
  background: #00a1d6;
  border-color: #00a1d6;
  color: #fff;
}
.tabs button.tab-red {
  color: #dc2626;
  border-color: #fecaca;
  background: #fef2f2;
}
.tabs button.tab-red.active {
  background: #dc2626;
  border-color: #dc2626;
  color: #fff;
}
.tabs button.tab-green {
  color: #16a34a;
  border-color: #bbf7d0;
  background: #f0fdf4;
}
.tabs button.tab-green.active {
  background: #16a34a;
  border-color: #16a34a;
  color: #fff;
}
.tabs button.tab-yellow {
  color: #d97706;
  border-color: #fde68a;
  background: #fffbeb;
}
.tabs button.tab-yellow.active {
  background: #d97706;
  border-color: #d97706;
  color: #fff;
}
.controls {
  display: flex;
  gap: 8px;
}
.search-input {
  flex: 1;
  padding: 6px 10px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
}
.sort-select {
  padding: 6px 8px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
  background: #fff;
}
.locate-btn {
  padding: 6px 10px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
  background: #f8fafc;
  color: #00a1d6;
  cursor: pointer;
  white-space: nowrap;
}
.locate-btn:hover {
  background: #e6f6fc;
  border-color: #99daf0;
}
.list-body {
  flex: 1;
  min-height: 220px;
  overflow-y: auto;
  padding: 8px 18px 16px;
}
.empty-tip {
  text-align: center;
  padding: 24px 0;
  color: #8a919f;
  font-size: 12px;
}
.dm-row {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 36px;
  box-sizing: border-box;
  padding: 0 6px;
  border-bottom: 1px solid #f4f6f8;
  font-size: 12px;
}
.dm-row.is-current {
  background: #f0f9ff;
  border-left: 3px solid #00a1d6;
  padding-left: 5px;
}
.time-link {
  border: none;
  background: #f0f7fb;
  color: #00a1d6;
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  flex-shrink: 0;
}
.time-link:hover {
  background: #dff2fa;
}
.dm-text {
  flex: 1;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  color: #1f2329;
}
.dup-count {
  font-size: 11px;
  color: #8a919f;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}
.badge {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}
.badge-hide {
  background: #fee2e2;
  color: #dc2626;
}
.badge-show {
  background: #dcfce7;
  color: #16a34a;
}
.badge-ai-ok {
  background: #f1f5f9;
  color: #475569;
}
.badge-pending {
  background: #fef3c7;
  color: #d97706;
}
</style>
