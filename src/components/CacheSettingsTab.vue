<script setup lang="ts">
import { onMounted, ref } from "vue";
import { formatCost } from "../core/cost";
import type { VideoCacheSummary } from "../core/types";
import {
  bulkPutVideoCache,
  clearVideoCache,
  deleteVideoCache,
  exportAllVideoCaches,
  exportVideoResultsToJson,
  getVideoCache,
  listVideoCacheSummaries,
  parseImportedVideoResults,
} from "../extension/video-cache";
import { downloadJson } from "../services/download";

const props = defineProps<{
  requestConfirm: (message: string, confirmText?: string, cancelText?: string) => Promise<boolean>;
}>();

const emit = defineEmits<{
  flash: [type: "ok" | "err", text: string];
  "count-change": [count: number];
}>();

const cacheSummaries = ref<VideoCacheSummary[]>([]);
const cacheLoading = ref(false);
const resultFileInput = ref<HTMLInputElement | null>(null);

async function refreshCacheList() {
  cacheLoading.value = true;
  try {
    const list = await listVideoCacheSummaries();
    cacheSummaries.value = list;
    emit("count-change", list.length);
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "读取缓存列表失败");
  } finally {
    cacheLoading.value = false;
  }
}

onMounted(() => {
  void refreshCacheList();
});

async function exportSingleCache(cid: number) {
  try {
    const rec = await getVideoCache(cid);
    if (!rec) {
      emit("flash", "err", "未找到该视频缓存");
      return;
    }
    downloadJson(`barrage-result-${cid}.json`, exportVideoResultsToJson([rec]));
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "导出失败");
  }
}

async function exportAllCache() {
  try {
    const records = await exportAllVideoCaches();
    if (!records.length) {
      emit("flash", "err", "当前没有可导出的视频缓存");
      return;
    }
    downloadJson("barrage-ai-filter-all-results.json", exportVideoResultsToJson(records));
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "导出失败");
  }
}

function triggerImportResults() {
  resultFileInput.value?.click();
}

async function onImportResultsFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const records = parseImportedVideoResults(text);
    const existingCids = new Set(cacheSummaries.value.map((s) => s.cid));
    const hasOverlap = records.some((r) => existingCids.has(r.cid));
    if (hasOverlap) {
      const ok = await props.requestConfirm(
        "导入数据中包含已缓存的视频 (同 cid)，是否覆盖原有结果？",
        "覆盖导入",
        "取消",
      );
      if (!ok) return;
    }
    const count = await bulkPutVideoCache(records);
    await refreshCacheList();
    emit("flash", "ok", `已成功导入 ${count} 条视频分析结果`);
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "导入分析结果失败");
  }
}

async function removeSingleCache(cid: number) {
  try {
    await deleteVideoCache(cid);
    await refreshCacheList();
    emit("flash", "ok", `已删除 cid=${cid} 的缓存`);
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "删除失败");
  }
}

async function clearAllCaches() {
  const ok = await props.requestConfirm(
    "确定清空所有已缓存的视频分析结果吗？此操作不可撤销。",
    "清空全部",
    "取消",
  );
  if (!ok) return;
  try {
    const count = await clearVideoCache();
    await refreshCacheList();
    emit("flash", "ok", `已清空 ${count} 条缓存记录`);
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "清空失败");
  }
}
</script>

<template>
  <div class="tab-body cache-body">
    <div class="cache-toolbar">
      <div class="cache-info">
        共享分析结果按视频 cid 存储，自动模式下已分析视频切换配置不会重复消耗额度。
      </div>
      <div class="cache-btns">
        <button class="btn-sm" @click="triggerImportResults">导入结果 JSON</button>
        <button class="btn-sm" @click="exportAllCache">导出全部</button>
        <button class="btn-sm danger" @click="clearAllCaches">清空全部</button>
        <input
          ref="resultFileInput"
          type="file"
          accept=".json,application/json"
          hidden
          @change="onImportResultsFile"
        />
      </div>
    </div>

    <div v-if="cacheLoading" class="empty-tip">加载缓存列表中…</div>
    <div v-else-if="!cacheSummaries.length" class="empty-tip">
      暂无已保存的视频分析缓存
    </div>
    <div v-else class="cache-list">
      <div v-for="item in cacheSummaries" :key="item.cid" class="cache-row">
        <div class="cache-main">
          <div class="cache-title">{{ item.title || `视频 cid=${item.cid}` }}</div>
          <div class="cache-meta">
            <span>cid: {{ item.cid }}</span>
            <span>配置: {{ item.profileName }}</span>
            <span>{{ item.totalItems }} 条 ({{ item.complete ? "完整" : "部分" }})</span>
            <span>请求 {{ item.stats.requestCount }} 次</span>
            <span>费用 {{ formatCost(item.stats) }}</span>
            <span>{{ new Date(item.analyzedAt).toLocaleString() }}</span>
          </div>
        </div>
        <div class="cache-row-btns">
          <button class="btn-sm" @click="exportSingleCache(item.cid)">导出</button>
          <button class="btn-sm danger" @click="removeSingleCache(item.cid)">删除</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tab-body {
  flex: 1;
  overflow: hidden;
  display: flex;
}
.cache-body {
  flex-direction: column;
  overflow-y: auto;
  padding: 14px 18px;
  gap: 12px;
}
.cache-info {
  background: #f4f8fb;
  border: 1px solid #d9ecf5;
  color: #3b5566;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
}
.cache-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
.cache-btns {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.cache-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.cache-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid #e4e7ec;
  border-radius: 8px;
}
.cache-title {
  font-weight: 600;
  margin-bottom: 4px;
}
.cache-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 11px;
  color: #64748b;
}
.cache-row-btns {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.btn-sm {
  padding: 5px 10px;
  border: 1px solid #d9dee6;
  background: #fff;
  color: #1f2329;
  border-radius: 6px;
  font-size: 12px;
  cursor: pointer;
}
.btn-sm:hover:not(:disabled) {
  background: #f4f6f8;
}
.btn-sm.danger {
  color: #dc2626;
  border-color: #fecaca;
}
.empty-tip {
  text-align: center;
  color: #8a919f;
  padding: 20px 0;
}
</style>
