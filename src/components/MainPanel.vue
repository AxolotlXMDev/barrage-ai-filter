<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { formatCost } from "../core/cost";
import type { VideoAnalysisRecord } from "../core/types";
import { canonicalVideoUrl, exportVideoResultsToJson } from "../extension/video-cache";
import { runOnce, stop } from "../services/engine";
import { hidePanelHost, seekTo, store, type FilterState } from "../services/state";
import DanmakuDetailModal from "./DanmakuDetailModal.vue";
import RetentionChart from "./RetentionChart.vue";
import SettingsModal from "./SettingsModal.vue";

const state = ref<FilterState>({ ...store.get() });
let unsubscribe: (() => void) | null = null;

const settingsOpen = ref(false);
const detailOpen = ref(false);
const logsExpanded = ref(false);

onMounted(() => {
  unsubscribe = store.subscribe((next) => {
    state.value = { ...next };
  });
});

onUnmounted(() => {
  unsubscribe?.();
});

const resolved = computed(() => store.getResolvedProfile());
const isAnalyzing = computed(() => state.value.phase === "analyzing");
const isDone = computed(() => state.value.phase === "done");

const statusLabel = computed(() => {
  if (state.value.phase === "analyzing") return "分析中…";
  if (state.value.phase === "error") return "分析出错";
  if (state.value.phase === "done") {
    return state.value.analysisComplete ? "已完成" : "动态决策中";
  }
  return "待分析";
});

function onProfileChange(e: Event) {
  const id = (e.target as HTMLSelectElement).value;
  void store.setActiveProfile(id);
}

function toggleMode() {
  void store.setMode(state.value.mode === "auto" ? "manual" : "auto");
}

function toggleIntercept() {
  store.patch({ interceptEnabled: !state.value.interceptEnabled });
}

function startOrRerun() {
  if (isAnalyzing.value) {
    stop();
  } else {
    void runOnce("manual", isDone.value);
  }
}

function exportCurrentResult() {
  if (!state.value.cid || !state.value.analysisItems.length) return;
  const record: VideoAnalysisRecord = {
    version: 2,
    cid: state.value.cid,
    aid: state.value.aid ?? 0,
    url: canonicalVideoUrl(location.href),
    title: state.value.title || `视频 cid=${state.value.cid}`,
    duration: state.value.duration,
    profileId: state.value.activeProfileId,
    profileName: state.value.analyzedProfileName || resolved.value.name,
    analyzedAt: state.value.analyzedAt ?? Date.now(),
    complete: state.value.analysisComplete,
    stats: state.value.stats,
    items: state.value.analysisItems,
  };
  const json = exportVideoResultsToJson([record]);
  const blob = new Blob([json], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `barrage-result-${state.value.cid}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
</script>

<template>
  <div class="baf-panel">
    <header class="panel-header">
      <div class="brand">
        <span class="dot" :class="state.phase"></span>
        <strong>弹幕 AI 过滤器</strong>
      </div>
      <div class="header-actions">
        <button
          class="mode-pill"
          :class="{ auto: state.mode === 'auto' }"
          @click="toggleMode"
          title="切换自动/手动分析模式"
        >
          {{ state.mode === "auto" ? "自动" : "手动" }}
        </button>
        <button
          class="icon-btn"
          @click="settingsOpen = true"
          title="设置与多配置管理"
          aria-label="设置"
        >
          ⚙
        </button>
        <button
          class="icon-btn"
          @click="hidePanelHost"
          title="最小化面板"
          aria-label="最小化"
        >
          —
        </button>
      </div>
    </header>

    <div class="profile-bar">
      <label class="profile-label" for="baf-profile-select">配置</label>
      <select
        id="baf-profile-select"
        class="profile-select"
        :value="state.activeProfileId"
        @change="onProfileChange"
      >
        <option v-for="p in state.profiles" :key="p.id" :value="p.id">
          {{ p.name }}
        </option>
      </select>
      <span class="config-tags">
        阈值 {{ resolved.hideThreshold.toFixed(2) }} ·
        {{
          resolved.dynamicWindowSeconds > 0
            ? `动态 ${resolved.dynamicWindowSeconds}s`
            : "整集"
        }}
      </span>
    </div>

    <div class="video-card">
      <img
        v-if="state.cover"
        :src="state.cover"
        alt=""
        class="video-cover"
        referrerpolicy="no-referrer"
      />
      <div class="video-meta">
        <div class="video-title" :title="state.title">
          {{ state.title || "等待读取视频信息…" }}
        </div>
        <div class="video-sub">
          <span>{{ statusLabel }}</span>
          <span v-if="state.danmakuCount">· 弹幕 {{ state.danmakuCount }}</span>
          <span v-if="state.analyzedProfileName">
            · 来源「{{ state.analyzedProfileName }}」
          </span>
        </div>
      </div>
    </div>

    <div v-if="state.errorMsg" class="error-box">{{ state.errorMsg }}</div>

    <div class="stats-grid">
      <div class="stat-cell">
        <span class="stat-label">请求次数</span>
        <span class="stat-val">
          {{ state.stats.requestCount }}
          <small v-if="state.stats.retryCount">(+{{ state.stats.retryCount }})</small>
        </span>
      </div>
      <div class="stat-cell">
        <span class="stat-label">输入 Tokens</span>
        <span class="stat-val">{{ state.stats.inputTokens.toLocaleString() }}</span>
      </div>
      <div class="stat-cell">
        <span class="stat-label">消耗金额</span>
        <span class="stat-val">{{ formatCost(state.stats) }}</span>
      </div>
      <div class="stat-cell">
        <span class="stat-label">已屏蔽 / 总计</span>
        <span class="stat-val">
          {{ state.filteredDm.length }} / {{ state.totalCount }}
        </span>
      </div>
    </div>

    <div v-if="isAnalyzing" class="progress-wrap">
      <div class="progress-bar">
        <div
          class="progress-fill"
          :style="{ width: `${Math.round(state.progress * 100)}%` }"
        ></div>
      </div>
      <span class="progress-text">
        {{ state.analyzedCount }} / {{ state.totalCount }}
      </span>
    </div>

    <RetentionChart
      :items="state.analysisItems"
      :duration="state.duration"
      :threshold="resolved.hideThreshold"
      :enabled="state.interceptEnabled"
      @seek="seekTo"
      @detail="detailOpen = true"
    />

    <div class="action-row">
      <button
        class="btn primary flex-1"
        :class="{ stop: isAnalyzing }"
        @click="startOrRerun"
      >
        {{ isAnalyzing ? "停止分析" : isDone ? "重新分析" : "开始分析" }}
      </button>
      <button
        class="btn"
        :disabled="!state.analysisItems.length"
        @click="toggleIntercept"
      >
        {{ state.interceptEnabled ? "暂停屏蔽" : "恢复屏蔽" }}
      </button>
      <button
        class="btn"
        :disabled="!state.analysisItems.length"
        @click="exportCurrentResult"
        title="导出当前视频分析结果 (JSON)"
      >
        导出
      </button>
    </div>

    <div class="logs-section">
      <button class="logs-toggle" @click="logsExpanded = !logsExpanded">
        <span>{{ logsExpanded ? "▾" : "▸" }} 运行日志 ({{ state.logs.length }})</span>
      </button>
      <div v-if="logsExpanded" class="logs-box">
        <div v-if="!state.logs.length" class="log-empty">暂无日志</div>
        <div v-for="(line, i) in state.logs" :key="i" class="log-line">{{ line }}</div>
      </div>
    </div>

    <SettingsModal :open="settingsOpen" @close="settingsOpen = false" />
    <DanmakuDetailModal
      :open="detailOpen"
      :items="state.analysisItems"
      :threshold="resolved.hideThreshold"
      :intercept-enabled="state.interceptEnabled"
      @close="detailOpen = false"
      @seek="seekTo"
    />
  </div>
</template>

<style scoped>
.baf-panel {
  width: 320px;
  background: #ffffff;
  border: 1px solid #e4e7ec;
  border-radius: 14px;
  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.14);
  padding: 12px 14px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #1f2329;
  font-size: 12px;
  box-sizing: border-box;
}
.panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 13px;
}
.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #94a3b8;
}
.dot.analyzing {
  background: #00a1d6;
}
.dot.done {
  background: #10b981;
}
.dot.error {
  background: #ef4444;
}
.header-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.mode-pill {
  border: 1px solid #d9dee6;
  background: #f8fafc;
  color: #475569;
  border-radius: 999px;
  padding: 2px 9px;
  font-size: 11px;
  cursor: pointer;
}
.mode-pill.auto {
  background: #e6f6fc;
  border-color: #99daf0;
  color: #00a1d6;
  font-weight: 600;
}
.icon-btn {
  border: none;
  background: transparent;
  color: #5b6472;
  font-size: 14px;
  width: 24px;
  height: 24px;
  border-radius: 6px;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.icon-btn:hover {
  background: #f2f4f7;
  color: #1f2329;
}
.profile-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 10px;
  padding: 6px 8px;
  background: #f8fafc;
  border: 1px solid #ebeef3;
  border-radius: 8px;
}
.profile-label {
  font-size: 11px;
  color: #64748b;
  flex-shrink: 0;
}
.profile-select {
  flex: 1;
  min-width: 0;
  border: 1px solid #d9dee6;
  border-radius: 5px;
  padding: 2px 6px;
  font-size: 11px;
  background: #fff;
  color: #1f2329;
}
.config-tags {
  font-size: 10px;
  color: #64748b;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.video-card {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}
.video-cover {
  width: 56px;
  height: 36px;
  border-radius: 6px;
  object-fit: cover;
  background: #f1f5f9;
  flex-shrink: 0;
}
.video-meta {
  flex: 1;
  min-width: 0;
}
.video-title {
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-bottom: 2px;
}
.video-sub {
  font-size: 11px;
  color: #64748b;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.error-box {
  margin-bottom: 10px;
  padding: 7px 10px;
  border-radius: 8px;
  background: #fef2f2;
  color: #dc2626;
  font-size: 11px;
  word-break: break-word;
}
.stats-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-bottom: 10px;
}
.stat-cell {
  background: #f8fafc;
  border: 1px solid #ebeef3;
  border-radius: 7px;
  padding: 5px 8px;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.stat-label {
  font-size: 10px;
  color: #8a919f;
}
.stat-val {
  font-size: 11px;
  font-weight: 600;
  color: #1f2329;
  font-variant-numeric: tabular-nums;
}
.progress-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}
.progress-bar {
  flex: 1;
  height: 6px;
  background: #e2e8f0;
  border-radius: 999px;
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: #00a1d6;
  transition: width 0.2s ease;
}
.progress-text {
  font-size: 10px;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}
.action-row {
  display: flex;
  gap: 6px;
  margin-bottom: 8px;
}
.btn {
  padding: 7px 10px;
  border: 1px solid #d9dee6;
  background: #ffffff;
  color: #1f2329;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}
.btn:hover:not(:disabled) {
  background: #f4f6f8;
}
.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.btn.primary {
  background: #00a1d6;
  border-color: #00a1d6;
  color: #ffffff;
}
.btn.primary:hover {
  background: #0091c2;
}
.btn.primary.stop {
  background: #ef4444;
  border-color: #ef4444;
}
.flex-1 {
  flex: 1;
}
.logs-section {
  border-top: 1px solid #ebeef3;
  padding-top: 6px;
}
.logs-toggle {
  border: none;
  background: transparent;
  padding: 2px 0;
  font-size: 11px;
  color: #64748b;
  cursor: pointer;
}
.logs-box {
  margin-top: 6px;
  max-height: 110px;
  overflow-y: auto;
  background: #0f172a;
  color: #e2e8f0;
  border-radius: 8px;
  padding: 6px 8px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  line-height: 1.45;
}
.log-empty {
  color: #94a3b8;
}
</style>
