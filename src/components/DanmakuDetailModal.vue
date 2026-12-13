<script setup lang="ts">
import { computed, ref } from "vue";
import { formatDuration, isItemHidden } from "../core/chart";
import type { DanmakuDecisionItem } from "../core/types";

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

type FilterTab = "all" | "hidden" | "rule-hide" | "rule-show" | "pending";
type SortOrder = "time-asc" | "time-desc" | "prob-desc" | "prob-asc";

const filterTab = ref<FilterTab>("all");
const sortOrder = ref<SortOrder>("time-asc");
const searchQuery = ref("");

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  const list = props.items.filter((item) => {
    if (q && !item.text.toLowerCase().includes(q)) return false;
    if (filterTab.value === "hidden") {
      return isItemHidden(item, props.threshold, props.interceptEnabled);
    }
    if (filterTab.value === "rule-hide") return item.source === "rule-hide";
    if (filterTab.value === "rule-show") return item.source === "rule-show";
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
    : "badge-ai-ok";
}
</script>

<template>
  <div v-if="open" class="baf-modal-backdrop" @click.self="emit('close')">
    <div class="baf-detail-modal" role="dialog" aria-label="弹幕决策明细">
      <header class="modal-header">
        <h3>弹幕决策明细（{{ filteredItems.length }} / {{ items.length }}）</h3>
        <button class="icon-btn" @click="emit('close')" aria-label="关闭">✕</button>
      </header>

      <div class="toolbar">
        <div class="tabs">
          <button :class="{ active: filterTab === 'all' }" @click="filterTab = 'all'">全部</button>
          <button :class="{ active: filterTab === 'hidden' }" @click="filterTab = 'hidden'">已屏蔽</button>
          <button :class="{ active: filterTab === 'rule-hide' }" @click="filterTab = 'rule-hide'">规则屏蔽</button>
          <button :class="{ active: filterTab === 'rule-show' }" @click="filterTab = 'rule-show'">规则放行</button>
          <button :class="{ active: filterTab === 'pending' }" @click="filterTab = 'pending'">待决策</button>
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
        </div>
      </div>

      <div class="list-body">
        <div v-if="!filteredItems.length" class="empty-tip">暂无符合条件的弹幕</div>
        <div
          v-for="(item, idx) in filteredItems.slice(0, 500)"
          :key="`${idx}-${item.time}-${item.text}`"
          class="dm-row"
        >
          <button class="time-link" @click="emit('seek', item.time)" title="跳转到此时间">
            {{ formatDuration(item.time) }}
          </button>
          <span class="dm-text">{{ item.text }}</span>
          <span class="badge" :class="badgeClass(item)">{{ badgeLabel(item) }}</span>
        </div>
        <div v-if="filteredItems.length > 500" class="more-tip">
          仅展示前 500 条，请使用搜索或筛选缩小范围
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
  gap: 6px;
  flex-wrap: wrap;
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
.list-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 18px 16px;
}
.empty-tip,
.more-tip {
  text-align: center;
  padding: 24px 0;
  color: #8a919f;
  font-size: 12px;
}
.dm-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 0;
  border-bottom: 1px solid #f4f6f8;
  font-size: 12px;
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
  word-break: break-word;
  color: #1f2329;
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
