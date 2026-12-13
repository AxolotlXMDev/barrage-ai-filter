<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { formatAmount, formatCost } from "../core/cost";
import {
  getPromptVariablePreview,
  PROMPT_VARIABLES,
} from "../core/prompt-vars";
import {
  createDefaultProfile,
  createEmptyProfile,
  DEFAULT_PROFILE_ID,
  exportProfilesToJson,
  mergeImportedProfiles,
  parseImportedProfiles,
  resolveDefaultProfile,
  resolveProfile,
} from "../core/profiles";
import { validateRegexPattern } from "../core/rules";
import type {
  FilterRule,
  ProfileConfig,
  RuleAction,
  VideoCacheSummary,
} from "../core/types";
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
import { testApi } from "../services/classify";
import { store } from "../services/state";

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

type SettingsTab = "profiles" | "rules" | "cache";
const activeTab = ref<SettingsTab>("profiles");

const draftProfiles = ref<ProfileConfig[]>([]);
const selectedId = ref<string>(DEFAULT_PROFILE_ID);
const activeProfileId = ref<string>(DEFAULT_PROFILE_ID);
const globalProfileId = ref<string>(DEFAULT_PROFILE_ID);
const resumeOnDone = ref(true);
const showApiKey = ref(false);
const includeApiKeyOnExport = ref(false);
const showDefaultRules = ref(true);

const statusMsg = ref<{ type: "ok" | "err"; text: string } | null>(null);
const testing = ref(false);
const testResult = ref<{ ok: boolean; text: string } | null>(null);

const cacheSummaries = ref<VideoCacheSummary[]>([]);
const cacheLoading = ref(false);

const profileFileInput = ref<HTMLInputElement | null>(null);
const resultFileInput = ref<HTMLInputElement | null>(null);
const systemPromptRef = ref<HTMLTextAreaElement | null>(null);
const questionInputRef = ref<HTMLInputElement | null>(null);
const lastPromptTarget = ref<"systemPrompt" | "question">("systemPrompt");

function promptVarTitle(key: string, label: string): string {
  const preview = getPromptVariablePreview(key, store.getPromptContext());
  return preview ? `${label}（当前：${preview}）` : `${label}（点击插入）`;
}

function insertPromptVar(token: string) {
  const target = lastPromptTarget.value;
  const el = target === "question" ? questionInputRef.value : systemPromptRef.value;
  const current = selectedProfile.value[target] ?? "";
  if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const nextVal = current.slice(0, start) + token + current.slice(end);
    selectedProfile.value[target] = nextVal;
    void nextTick(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
    return;
  }
  selectedProfile.value[target] = current ? `${current}${token}` : token;
}

function cloneProfiles(list: ProfileConfig[]): ProfileConfig[] {
  return JSON.parse(JSON.stringify(list)) as ProfileConfig[];
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return;
    const s = store.get();
    draftProfiles.value = cloneProfiles(s.profiles);
    activeProfileId.value = s.activeProfileId;
    globalProfileId.value = s.globalProfileId;
    selectedId.value = s.activeProfileId;
    resumeOnDone.value = s.resumeOnDone;
    statusMsg.value = null;
    testResult.value = null;
    void refreshCacheList();
  },
);

const defaultProfile = computed(
  () =>
    draftProfiles.value.find((p) => p.id === DEFAULT_PROFILE_ID) ??
    createDefaultProfile(),
);

const resolvedDefault = computed(() => resolveDefaultProfile(defaultProfile.value));

const selectedProfile = computed(
  () =>
    draftProfiles.value.find((p) => p.id === selectedId.value) ??
    defaultProfile.value,
);

const isSelectedDefault = computed(
  () => selectedProfile.value.id === DEFAULT_PROFILE_ID,
);

const resolvedSelected = computed(() =>
  resolveProfile(selectedProfile.value, defaultProfile.value),
);

function setFlash(type: "ok" | "err", text: string) {
  statusMsg.value = { type, text };
}

function addProfile() {
  const id = `profile_${Date.now().toString(36)}`;
  const idx = draftProfiles.value.length;
  const created = createEmptyProfile(id, `配置 ${idx}`);
  draftProfiles.value.push(created);
  selectedId.value = id;
  testResult.value = null;
}

function duplicateSelected() {
  const src = selectedProfile.value;
  const id = `profile_${Date.now().toString(36)}`;
  const copy = JSON.parse(JSON.stringify(src)) as ProfileConfig;
  copy.id = id;
  copy.name = `${src.name} 副本`;
  if (src.id === DEFAULT_PROFILE_ID) {
    copy.replaceMode = "replace";
  }
  draftProfiles.value.push(copy);
  selectedId.value = id;
  testResult.value = null;
}

function deleteSelected() {
  if (isSelectedDefault.value) return;
  const id = selectedProfile.value.id;
  draftProfiles.value = draftProfiles.value.filter((p) => p.id !== id);
  if (activeProfileId.value === id) {
    activeProfileId.value = DEFAULT_PROFILE_ID;
  }
  if (globalProfileId.value === id) {
    globalProfileId.value = DEFAULT_PROFILE_ID;
  }
  selectedId.value = DEFAULT_PROFILE_ID;
}

function resetDefault() {
  const fresh = createDefaultProfile();
  const idx = draftProfiles.value.findIndex((p) => p.id === DEFAULT_PROFILE_ID);
  if (idx !== -1) draftProfiles.value[idx] = fresh;
  setFlash("ok", "已重置 default 配置为默认值（保存后生效）");
}

function downloadJson(filename: string, content: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCurrentProfile() {
  const json = exportProfilesToJson([selectedProfile.value], {
    includeApiKey: includeApiKeyOnExport.value,
  });
  downloadJson(`profile-${selectedProfile.value.id}.json`, json);
}

function exportAllProfiles() {
  const json = exportProfilesToJson(draftProfiles.value, {
    includeApiKey: includeApiKeyOnExport.value,
  });
  downloadJson("barrage-ai-filter-profiles.json", json);
}

function triggerImportProfiles() {
  profileFileInput.value?.click();
}

async function onImportProfilesFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const imported = parseImportedProfiles(text);
    const hasConflict = imported.some(
      (p) =>
        p.id !== DEFAULT_PROFILE_ID &&
        draftProfiles.value.some((existing) => existing.id === p.id),
    );
    const strategy =
      hasConflict && !confirm("检测到同 ID 的配置文件，是否覆盖？取消则保留为副本。")
        ? "copy"
        : "overwrite";
    draftProfiles.value = mergeImportedProfiles(
      draftProfiles.value,
      imported,
      strategy,
    );
    setFlash("ok", `成功导入 ${imported.length} 个配置文件（保存后生效）`);
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "导入失败");
  }
}

async function runApiTest() {
  testing.value = true;
  testResult.value = null;
  try {
    const res = await testApi(resolvedSelected.value, store.getPromptContext());
    if (res.ok) {
      const costTip =
        res.apiCostUsd !== null ? `，平台费用 ${formatAmount(res.apiCostUsd, "USD")}` : "";
      testResult.value = {
        ok: true,
        text: `连接成功 (${res.elapsedMs}ms)，测试评分 ${(res.probability * 100).toFixed(0)}%${costTip}`,
      };
    } else {
      testResult.value = { ok: false, text: `[${res.code}] ${res.message}` };
    }
  } finally {
    testing.value = false;
  }
}

function addRegexRule() {
  selectedProfile.value.rules.push({
    id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    name: "",
    type: "regex",
    pattern: "",
    flags: "i",
    action: "force_hide",
  });
}

function addLengthRule() {
  selectedProfile.value.rules.push({
    id: `rule_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    enabled: true,
    name: "",
    type: "length",
    min: null,
    max: 3,
    action: "force_hide",
  });
}

function moveRule(index: number, delta: number) {
  const rules = selectedProfile.value.rules;
  const target = index + delta;
  if (target < 0 || target >= rules.length) return;
  const [item] = rules.splice(index, 1);
  rules.splice(target, 0, item);
}

function removeRule(index: number) {
  selectedProfile.value.rules.splice(index, 1);
}

function ruleError(rule: FilterRule): string | null {
  if (rule.type !== "regex") return null;
  if (!rule.pattern) return "请输入正则表达式";
  const res = validateRegexPattern(rule.pattern, rule.flags);
  return res.ok ? null : res.error;
}

function actionLabel(action: RuleAction): string {
  if (action === "force_hide") return "强制不显示";
  if (action === "force_show") return "强制显示";
  return "交由决策模型";
}

async function saveAndClose() {
  await store.saveSettings({
    profiles: draftProfiles.value,
    activeProfileId: activeProfileId.value,
    globalProfileId: globalProfileId.value,
    resumeOnDone: resumeOnDone.value,
  });
  emit("close");
}

// ---- 缓存管理 ----
async function refreshCacheList() {
  cacheLoading.value = true;
  try {
    cacheSummaries.value = await listVideoCacheSummaries();
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "读取缓存列表失败");
  } finally {
    cacheLoading.value = false;
  }
}

async function exportSingleCache(cid: number) {
  try {
    const rec = await getVideoCache(cid);
    if (!rec) {
      setFlash("err", "未找到该视频缓存");
      return;
    }
    downloadJson(`barrage-result-${cid}.json`, exportVideoResultsToJson([rec]));
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "导出失败");
  }
}

async function exportAllCache() {
  try {
    const records = await exportAllVideoCaches();
    if (!records.length) {
      setFlash("err", "当前没有可导出的视频缓存");
      return;
    }
    downloadJson("barrage-ai-filter-all-results.json", exportVideoResultsToJson(records));
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "导出失败");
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
    if (
      hasOverlap &&
      !confirm("导入数据中包含已缓存的视频 (同 cid)，是否覆盖原有结果？")
    ) {
      return;
    }
    const count = await bulkPutVideoCache(records);
    await refreshCacheList();
    setFlash("ok", `已成功导入 ${count} 条视频分析结果`);
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "导入分析结果失败");
  }
}

async function removeSingleCache(cid: number) {
  try {
    await deleteVideoCache(cid);
    await refreshCacheList();
    setFlash("ok", `已删除 cid=${cid} 的缓存`);
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "删除失败");
  }
}

async function clearAllCaches() {
  if (!confirm("确定清空所有已缓存的视频分析结果吗？")) return;
  try {
    const count = await clearVideoCache();
    await refreshCacheList();
    setFlash("ok", `已清空 ${count} 条缓存记录`);
  } catch (err) {
    setFlash("err", err instanceof Error ? err.message : "清空失败");
  }
}
</script>

<template>
  <div v-if="open" class="baf-modal-backdrop" @click.self="emit('close')">
    <div class="baf-settings-modal" role="dialog" aria-label="弹幕 AI 过滤器设置">
      <header class="modal-header">
        <div class="header-left">
          <h3>设置与配置管理</h3>
          <nav class="main-tabs">
            <button
              :class="{ active: activeTab === 'profiles' }"
              @click="activeTab = 'profiles'"
            >
              配置文件
            </button>
            <button
              :class="{ active: activeTab === 'rules' }"
              @click="activeTab = 'rules'"
            >
              匹配规则 ({{ selectedProfile.rules.length }})
            </button>
            <button
              :class="{ active: activeTab === 'cache' }"
              @click="activeTab = 'cache'"
            >
              分析缓存 ({{ cacheSummaries.length }})
            </button>
          </nav>
        </div>
        <button class="icon-btn" @click="emit('close')" aria-label="关闭">✕</button>
      </header>

      <div v-if="statusMsg" class="flash-bar" :class="statusMsg.type">
        <span>{{ statusMsg.text }}</span>
        <button @click="statusMsg = null">✕</button>
      </div>

      <!-- Tab 1: 配置文件 -->
      <div v-if="activeTab === 'profiles'" class="tab-body profiles-layout">
        <aside class="profile-sidebar">
          <div class="sidebar-actions">
            <button class="btn-sm primary" @click="addProfile">+ 新建</button>
            <button class="btn-sm" @click="duplicateSelected">复制</button>
            <button
              class="btn-sm danger"
              :disabled="isSelectedDefault"
              @click="deleteSelected"
            >
              删除
            </button>
          </div>

          <ul class="profile-list">
            <li
              v-for="p in draftProfiles"
              :key="p.id"
              :class="{
                selected: p.id === selectedId,
                active: p.id === activeProfileId,
              }"
              @click="
                selectedId = p.id;
                testResult = null;
              "
            >
              <span class="p-name">{{ p.name }}</span>
              <span class="p-badges">
                <span v-if="p.id === activeProfileId" class="p-badge">使用中</span>
                <span v-if="p.id === globalProfileId" class="p-badge default-new">新视频默认</span>
                <span
                  v-else-if="p.id === DEFAULT_PROFILE_ID && p.id !== activeProfileId"
                  class="p-badge muted"
                >
                  兜底
                </span>
              </span>
            </li>
          </ul>

          <div class="io-box">
            <label class="checkbox-row">
              <input v-model="includeApiKeyOnExport" type="checkbox" />
              <span>导出时包含 API Key</span>
            </label>
            <div class="io-btns">
              <button class="btn-sm" @click="exportCurrentProfile">导出当前</button>
              <button class="btn-sm" @click="exportAllProfiles">导出全部</button>
              <button class="btn-sm" @click="triggerImportProfiles">导入 JSON</button>
            </div>
            <input
              ref="profileFileInput"
              type="file"
              accept=".json,application/json"
              hidden
              @change="onImportProfilesFile"
            />
          </div>
        </aside>

        <section class="profile-editor">
          <div class="editor-top">
            <div class="editor-title">
              <strong>{{ selectedProfile.name }}</strong>
              <span v-if="!isSelectedDefault" class="inherit-hint">
                留空字段将自动继承 default 配置
              </span>
            </div>
            <div class="editor-top-btns">
              <button
                v-if="selectedProfile.id !== activeProfileId"
                class="btn-sm primary"
                @click="activeProfileId = selectedProfile.id"
              >
                设为当前使用
              </button>
              <button
                v-if="selectedProfile.id !== globalProfileId"
                class="btn-sm"
                @click="globalProfileId = selectedProfile.id"
              >
                设为新视频默认
              </button>
              <button
                v-if="isSelectedDefault"
                class="btn-sm"
                @click="resetDefault"
              >
                恢复默认
              </button>
            </div>
          </div>

          <div class="form-grid">
            <label class="field">
              <span>配置名称</span>
              <input
                v-model="selectedProfile.name"
                type="text"
                :disabled="isSelectedDefault"
              />
            </label>

            <label class="field">
              <span>模型 (model)</span>
              <input
                v-model="selectedProfile.model"
                type="text"
                :placeholder="
                  isSelectedDefault
                    ? 'jev-latest'
                    : `继承 default: ${resolvedDefault.model}`
                "
              />
            </label>

            <label class="field full">
              <span>接口地址 (Base URL)</span>
              <input
                v-model="selectedProfile.baseUrl"
                type="text"
                :placeholder="
                  isSelectedDefault
                    ? 'https://api.typesafe.ai/v1/systemone'
                    : `继承 default: ${resolvedDefault.baseUrl}`
                "
              />
            </label>

            <label class="field full">
              <span>API Key</span>
              <div class="input-with-btn">
                <input
                  v-model="selectedProfile.apiKey"
                  :type="showApiKey ? 'text' : 'password'"
                  :placeholder="
                    isSelectedDefault
                      ? '填写 API Key'
                      : resolvedDefault.apiKey
                        ? '留空则继承 default 的 API Key'
                        : '填写 API Key'
                  "
                />
                <button
                  type="button"
                  class="btn-sm"
                  @click="showApiKey = !showApiKey"
                >
                  {{ showApiKey ? "隐藏" : "显示" }}
                </button>
              </div>
            </label>

            <label class="field">
              <span>认证请求头（可选）</span>
              <input
                v-model="selectedProfile.authHeader"
                type="text"
                :placeholder="
                  isSelectedDefault
                    ? '留空使用 Authorization'
                    : `继承 default: ${resolvedDefault.authHeader || 'Authorization'}`
                "
              />
            </label>

            <label class="field">
              <span>认证前缀（可选）</span>
              <input
                v-model="selectedProfile.authPrefix"
                type="text"
                :placeholder="
                  isSelectedDefault
                    ? 'Bearer'
                    : `继承 default: ${resolvedDefault.authPrefix || 'Bearer'}`
                "
              />
            </label>

            <label class="field full">
              <span>额外请求头 JSON（可选）</span>
              <input
                v-model="selectedProfile.extraHeaders"
                type="text"
                :placeholder="
                  isSelectedDefault
                    ? '例如 {&quot;HTTP-Referer&quot;:&quot;https://example.com&quot;}'
                    : `继承 default: ${resolvedDefault.extraHeaders || '无'}`
                "
              />
            </label>

            <label class="field full">
              <span>System Prompt（Jev state）</span>
              <textarea
                ref="systemPromptRef"
                v-model="selectedProfile.systemPrompt"
                rows="3"
                @focus="lastPromptTarget = 'systemPrompt'"
                :placeholder="
                  isSelectedDefault
                    ? ''
                    : `留空继承 default：${resolvedDefault.systemPrompt.slice(0, 48)}…`
                "
              />
              <div class="var-bar">
                <span class="var-label">可选变量（点击插入）：</span>
                <button
                  v-for="v in PROMPT_VARIABLES"
                  :key="v.key"
                  type="button"
                  class="var-chip"
                  :title="promptVarTitle(v.key, v.label)"
                  @click="insertPromptVar(v.token)"
                >
                  <code>{{ v.token }}</code>
                  <span>{{ v.label }}</span>
                </button>
              </div>
            </label>

            <label class="field full">
              <span>逐条判定问题（Jev question）</span>
              <input
                ref="questionInputRef"
                v-model="selectedProfile.question"
                type="text"
                @focus="lastPromptTarget = 'question'"
                :placeholder="
                  isSelectedDefault
                    ? '这条弹幕是否应该被屏蔽？'
                    : `继承 default: ${resolvedDefault.question}`
                "
              />
            </label>

            <label class="field">
              <span>
                屏蔽阈值 (0~1)
                <button
                  v-if="!isSelectedDefault && selectedProfile.hideThreshold != null"
                  type="button"
                  class="link-clear"
                  @click="selectedProfile.hideThreshold = null"
                >
                  清空(继承)
                </button>
              </span>
              <div class="threshold-row">
                <input
                  v-model.number="selectedProfile.hideThreshold"
                  type="number"
                  min="0"
                  max="1"
                  step="0.01"
                  :placeholder="
                    isSelectedDefault
                      ? '0.7'
                      : `继承: ${resolvedDefault.hideThreshold}`
                  "
                />
                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.01"
                  :value="resolvedSelected.hideThreshold"
                  @input="
                    selectedProfile.hideThreshold = Number(
                      ($event.target as HTMLInputElement).value,
                    )
                  "
                />
              </div>
            </label>

            <label class="field">
              <span>动态决策窗口（秒，0 = 整集）</span>
              <input
                v-model.number="selectedProfile.dynamicWindowSeconds"
                type="number"
                min="0"
                step="5"
                :placeholder="
                  isSelectedDefault
                    ? '0 (一次性全集)'
                    : `继承 default: ${resolvedDefault.dynamicWindowSeconds}s`
                "
              />
            </label>

            <label class="field">
              <span>单批条数 (1~1000)</span>
              <input
                v-model.number="selectedProfile.batchSize"
                type="number"
                min="1"
                max="1000"
                :placeholder="
                  isSelectedDefault ? '1000' : `继承: ${resolvedDefault.batchSize}`
                "
              />
            </label>

            <label class="field">
              <span>并发数 (1~16)</span>
              <input
                v-model.number="selectedProfile.concurrency"
                type="number"
                min="1"
                max="16"
                :placeholder="
                  isSelectedDefault ? '10' : `继承: ${resolvedDefault.concurrency}`
                "
              />
            </label>

            <label class="field">
              <span>单次请求超时（秒）</span>
              <input
                v-model.number="selectedProfile.requestTimeoutSeconds"
                type="number"
                min="1"
                max="600"
                :placeholder="
                  isSelectedDefault
                    ? '60'
                    : `继承: ${resolvedDefault.requestTimeoutSeconds}s`
                "
              />
            </label>

            <label class="field">
              <span>屏蔽替换方式</span>
              <select v-model="selectedProfile.replaceMode">
                <option v-if="!isSelectedDefault" value="inherit">
                  继承 default ({{
                    resolvedDefault.replaceMode === "hide"
                      ? "直接隐藏"
                      : resolvedDefault.replaceText
                  }})
                </option>
                <option value="replace">替换为指定文本</option>
                <option value="hide">直接隐藏</option>
              </select>
            </label>

            <label
              v-if="selectedProfile.replaceMode === 'replace'"
              class="field full"
            >
              <span>替换占位文本</span>
              <input
                v-model="selectedProfile.replaceText"
                type="text"
                placeholder="<已屏蔽>"
              />
            </label>

            <label class="field">
              <span>输入单价（每 1M Tokens，用于估算）</span>
              <input
                v-model.number="selectedProfile.inputPricePerMillion"
                type="number"
                min="0"
                step="0.01"
                :placeholder="
                  isSelectedDefault
                    ? '留空不估算'
                    : `继承: ${resolvedDefault.inputPricePerMillion ?? '无'}`
                "
              />
            </label>

            <label class="field">
              <span>计费币种</span>
              <select v-model="selectedProfile.currency">
                <option v-if="!isSelectedDefault" :value="null">
                  继承 default ({{ resolvedDefault.currency }})
                </option>
                <option value="USD">USD ($)</option>
                <option value="CNY">CNY (¥)</option>
              </select>
            </label>
          </div>

          <div class="test-row">
            <button
              type="button"
              class="btn-sm"
              :disabled="testing"
              @click="runApiTest"
            >
              {{ testing ? "测试中…" : "测试当前配置接口" }}
            </button>
            <span
              v-if="testResult"
              class="test-msg"
              :class="testResult.ok ? 'ok' : 'err'"
            >
              {{ testResult.text }}
            </span>
          </div>
        </section>
      </div>

      <!-- Tab 2: 匹配规则 -->
      <div v-else-if="activeTab === 'rules'" class="tab-body rules-body">
        <div class="rules-intro">
          短路顺序：先按顺序匹配 <strong>default</strong> 规则，再匹配当前配置
          <strong>{{ selectedProfile.name }}</strong> 的规则；首个命中立即结束，均未命中则交由决策模型。
        </div>

        <div v-if="!isSelectedDefault" class="default-rules-box">
          <button
            class="collapse-toggle"
            @click="showDefaultRules = !showDefaultRules"
          >
            <span>
              {{ showDefaultRules ? "▾" : "▸" }}
              default 优先规则（只读，共 {{ defaultProfile.rules.filter(r => r.enabled).length }} 条启用）
            </span>
          </button>
          <div v-if="showDefaultRules" class="readonly-rules">
            <div v-if="!defaultProfile.rules.length" class="empty-tip">
              default 配置暂无规则
            </div>
            <div
              v-for="r in defaultProfile.rules"
              :key="r.id"
              class="readonly-rule-row"
              :class="{ disabled: !r.enabled }"
            >
              <span class="rule-tag">{{ r.type === "regex" ? "正则" : "长度" }}</span>
              <span class="rule-desc">
                {{
                  r.type === "regex"
                    ? `/${r.pattern}/${r.flags}`
                    : `长度 ${r.min ?? "0"} ~ ${r.max ?? "∞"}`
                }}
              </span>
              <span class="rule-act">{{ actionLabel(r.action) }}</span>
            </div>
          </div>
        </div>

        <div class="rules-toolbar">
          <strong>{{ selectedProfile.name }} 的规则列表</strong>
          <div class="rules-add-btns">
            <button class="btn-sm primary" @click="addRegexRule">+ 正则规则</button>
            <button class="btn-sm primary" @click="addLengthRule">+ 长度规则</button>
          </div>
        </div>

        <div v-if="!selectedProfile.rules.length" class="empty-tip">
          暂无自定义规则，所有弹幕将直接交由决策模型判断。
        </div>

        <div class="rules-list">
          <div
            v-for="(rule, index) in selectedProfile.rules"
            :key="rule.id"
            class="rule-card"
            :class="{ disabled: !rule.enabled }"
          >
            <div class="rule-card-head">
              <label class="checkbox-row">
                <input v-model="rule.enabled" type="checkbox" />
                <span class="rule-tag">
                  {{ rule.type === "regex" ? "正则" : "长度" }}
                </span>
              </label>
              <input
                v-model="rule.name"
                type="text"
                class="rule-name-input"
                placeholder="规则备注（可选）"
              />
              <select v-model="rule.action" class="rule-action-select">
                <option value="force_hide">强制不显示</option>
                <option value="decide">交由决策模型</option>
                <option value="force_show">强制显示</option>
              </select>
              <div class="rule-ops">
                <button
                  class="btn-xs"
                  :disabled="index === 0"
                  @click="moveRule(index, -1)"
                >
                  ↑
                </button>
                <button
                  class="btn-xs"
                  :disabled="index === selectedProfile.rules.length - 1"
                  @click="moveRule(index, 1)"
                >
                  ↓
                </button>
                <button class="btn-xs danger" @click="removeRule(index)">✕</button>
              </div>
            </div>

            <div v-if="rule.type === 'regex'" class="rule-card-body">
              <input
                v-model="rule.pattern"
                type="text"
                class="flex-1"
                placeholder="正则表达式，例如 ^打卡|剧透"
              />
              <input
                v-model="rule.flags"
                type="text"
                class="flags-input"
                placeholder="flags (如 i)"
              />
            </div>

            <div v-else class="rule-card-body">
              <span>最短字符数：</span>
              <input
                v-model.number="rule.min"
                type="number"
                min="0"
                class="num-input"
                placeholder="不限"
              />
              <span>最长字符数：</span>
              <input
                v-model.number="rule.max"
                type="number"
                min="0"
                class="num-input"
                placeholder="不限"
              />
            </div>

            <div v-if="ruleError(rule)" class="rule-err">
              {{ ruleError(rule) }}
            </div>
          </div>
        </div>
      </div>

      <!-- Tab 3: 分析缓存 -->
      <div v-else class="tab-body cache-body">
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

      <footer class="modal-footer">
        <label class="checkbox-row">
          <input v-model="resumeOnDone" type="checkbox" />
          <span>自动模式分析完成后自动恢复播放</span>
        </label>
        <div class="footer-btns">
          <button class="btn-sm" @click="emit('close')">取消</button>
          <button class="btn-sm primary" @click="saveAndClose">保存配置</button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.baf-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  z-index: 2147483644;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.baf-settings-modal {
  width: min(820px, 95vw);
  height: min(640px, 88vh);
  background: #ffffff;
  border-radius: 14px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.25);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color: #1f2329;
  font-size: 12px;
}
.modal-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 18px;
  border-bottom: 1px solid #ebeef3;
}
.header-left {
  display: flex;
  align-items: center;
  gap: 18px;
}
.modal-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.main-tabs {
  display: flex;
  gap: 6px;
}
.main-tabs button {
  border: 1px solid transparent;
  background: #f4f6f8;
  color: #5b6472;
  padding: 5px 12px;
  border-radius: 8px;
  font-size: 12px;
  cursor: pointer;
}
.main-tabs button.active {
  background: #e6f6fc;
  color: #00a1d6;
  border-color: #bfe8f7;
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
.flash-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 7px 18px;
  font-size: 12px;
}
.flash-bar.ok {
  background: #ecfdf5;
  color: #059669;
}
.flash-bar.err {
  background: #fef2f2;
  color: #dc2626;
}
.flash-bar button {
  border: none;
  background: transparent;
  cursor: pointer;
  color: inherit;
}
.tab-body {
  flex: 1;
  overflow: hidden;
  display: flex;
}
.profiles-layout {
  flex-direction: row;
}
.profile-sidebar {
  width: 220px;
  border-right: 1px solid #ebeef3;
  display: flex;
  flex-direction: column;
  padding: 12px;
  gap: 10px;
  background: #fafbfd;
}
.sidebar-actions {
  display: flex;
  gap: 6px;
}
.profile-list {
  list-style: none;
  margin: 0;
  padding: 0;
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.profile-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 10px;
  border-radius: 8px;
  cursor: pointer;
  border: 1px solid transparent;
}
.profile-list li:hover {
  background: #eef2f6;
}
.profile-list li.selected {
  background: #e6f6fc;
  border-color: #bfe8f7;
}
.p-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.p-badges {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}
.p-badge {
  font-size: 10px;
  padding: 1px 6px;
  border-radius: 999px;
  background: #00a1d6;
  color: #fff;
  flex-shrink: 0;
}
.p-badge.default-new {
  background: #ecfdf5;
  color: #059669;
}
.p-badge.muted {
  background: #e5e7eb;
  color: #4b5563;
}
.var-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 4px;
}
.var-label {
  font-size: 11px;
  color: #64748b;
}
.var-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border: 1px solid #d9dee6;
  border-radius: 999px;
  background: #f8fafc;
  color: #334155;
  font-size: 11px;
  cursor: pointer;
}
.var-chip:hover {
  background: #e6f6fc;
  border-color: #99daf0;
  color: #0077a3;
}
.var-chip code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  color: #00a1d6;
}
.io-box {
  border-top: 1px solid #ebeef3;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.io-btns {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.profile-editor {
  flex: 1;
  overflow-y: auto;
  padding: 14px 18px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.editor-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.editor-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.editor-top-btns {
  display: flex;
  gap: 6px;
}
.inherit-hint {
  font-size: 11px;
  color: #8a919f;
}
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px 12px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field.full {
  grid-column: 1 / -1;
}
.field > span {
  font-size: 11px;
  color: #5b6472;
  display: flex;
  justify-content: space-between;
}
.field input,
.field select,
.field textarea {
  padding: 6px 9px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
  font-family: inherit;
  background: #fff;
  color: #1f2329;
  box-sizing: border-box;
}
.input-with-btn {
  display: flex;
  gap: 6px;
}
.input-with-btn input {
  flex: 1;
}
.threshold-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.threshold-row input[type="number"] {
  width: 82px;
}
.threshold-row input[type="range"] {
  flex: 1;
  accent-color: #00a1d6;
}
.link-clear {
  border: none;
  background: transparent;
  color: #00a1d6;
  font-size: 11px;
  cursor: pointer;
  padding: 0;
}
.test-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-top: 4px;
}
.test-msg.ok {
  color: #059669;
}
.test-msg.err {
  color: #dc2626;
}
.rules-body,
.cache-body {
  flex-direction: column;
  overflow-y: auto;
  padding: 14px 18px;
  gap: 12px;
}
.rules-intro,
.cache-info {
  background: #f4f8fb;
  border: 1px solid #d9ecf5;
  color: #3b5566;
  padding: 8px 12px;
  border-radius: 8px;
  font-size: 12px;
}
.default-rules-box {
  border: 1px solid #ebeef3;
  border-radius: 8px;
  padding: 8px 12px;
  background: #fafbfd;
}
.collapse-toggle {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  color: #475569;
  cursor: pointer;
}
.readonly-rules {
  margin-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.readonly-rule-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.readonly-rule-row.disabled {
  opacity: 0.5;
}
.rule-desc {
  flex: 1;
  font-family: monospace;
}
.rule-act {
  color: #00a1d6;
  font-size: 11px;
}
.rules-toolbar,
.cache-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
.rules-add-btns,
.cache-btns {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.rules-list,
.cache-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rule-card {
  border: 1px solid #e4e7ec;
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  background: #fff;
}
.rule-card.disabled {
  opacity: 0.6;
  background: #fafbfd;
}
.rule-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rule-tag {
  background: #eef2f6;
  color: #475569;
  padding: 2px 6px;
  border-radius: 4px;
  font-size: 11px;
}
.rule-name-input {
  flex: 1;
  padding: 4px 8px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
}
.rule-action-select {
  padding: 4px 8px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
}
.rule-ops {
  display: flex;
  gap: 4px;
}
.rule-card-body {
  display: flex;
  align-items: center;
  gap: 8px;
}
.rule-card-body input {
  padding: 5px 8px;
  border: 1px solid #d9dee6;
  border-radius: 6px;
  font-size: 12px;
}
.flex-1 {
  flex: 1;
}
.flags-input {
  width: 76px;
}
.num-input {
  width: 90px;
}
.rule-err {
  color: #dc2626;
  font-size: 11px;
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
.modal-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 18px;
  border-top: 1px solid #ebeef3;
  background: #fafbfd;
}
.footer-btns {
  display: flex;
  gap: 8px;
}
.checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  cursor: pointer;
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
.btn-sm.primary {
  background: #00a1d6;
  border-color: #00a1d6;
  color: #fff;
}
.btn-sm.primary:hover:not(:disabled) {
  background: #0091c2;
}
.btn-sm.danger,
.btn-xs.danger {
  color: #dc2626;
  border-color: #fecaca;
}
.btn-sm:disabled,
.btn-xs:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.btn-xs {
  padding: 2px 6px;
  border: 1px solid #d9dee6;
  background: #fff;
  border-radius: 4px;
  font-size: 11px;
  cursor: pointer;
}
.empty-tip {
  text-align: center;
  color: #8a919f;
  padding: 20px 0;
}
</style>
