<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { formatAmount } from "../core/cost";
import {
  createDefaultProfile,
  createEmptyProfile,
  DEFAULT_PROFILE_ID,
  exportProfilesToJson,
  mergeImportedProfiles,
  parseImportedProfiles,
} from "../core/profiles";
import { getPromptVariablePreview, PROMPT_VARIABLES } from "../core/prompt-vars";
import type { ProfileConfig, ResolvedProfile } from "../core/types";
import { testApi } from "../services/classify";
import { downloadJson } from "../services/download";
import { store } from "../services/state";

const props = defineProps<{
  draftProfiles: ProfileConfig[];
  selectedId: string;
  activeProfileId: string;
  globalProfileId: string;
  selectedProfile: ProfileConfig;
  isSelectedDefault: boolean;
  resolvedDefault: ResolvedProfile;
  resolvedSelected: ResolvedProfile;
  requestConfirm: (message: string, confirmText?: string, cancelText?: string) => Promise<boolean>;
}>();

const emit = defineEmits<{
  "update:draftProfiles": [profiles: ProfileConfig[]];
  "update:selectedId": [id: string];
  "update:activeProfileId": [id: string];
  "update:globalProfileId": [id: string];
  flash: [type: "ok" | "err", text: string];
}>();

const showApiKey = ref(false);
const includeApiKeyOnExport = ref(false);
const testing = ref(false);
const testResult = ref<{ ok: boolean; text: string } | null>(null);

const profileFileInput = ref<HTMLInputElement | null>(null);
const systemPromptRef = ref<HTMLTextAreaElement | null>(null);
const questionInputRef = ref<HTMLInputElement | null>(null);
const lastPromptTarget = ref<"systemPrompt" | "question">("systemPrompt");

const selected = computed(() => props.selectedProfile);

function promptVarTitle(key: string, label: string): string {
  const preview = getPromptVariablePreview(key, store.getPromptContext());
  return preview ? `${label}（当前：${preview}）` : `${label}（点击插入）`;
}

function insertPromptVar(token: string) {
  const target = lastPromptTarget.value;
  const el = target === "question" ? questionInputRef.value : systemPromptRef.value;
  const current = selected.value[target] ?? "";
  if (el && typeof el.selectionStart === "number" && typeof el.selectionEnd === "number") {
    const start = el.selectionStart;
    const end = el.selectionEnd;
    selected.value[target] = current.slice(0, start) + token + current.slice(end);
    void nextTick(() => {
      el.focus();
      const pos = start + token.length;
      el.setSelectionRange(pos, pos);
    });
    return;
  }
  selected.value[target] = current ? `${current}${token}` : token;
}

function selectProfile(id: string) {
  emit("update:selectedId", id);
  testResult.value = null;
}

function addProfile() {
  const id = `profile_${Date.now().toString(36)}`;
  const idx = props.draftProfiles.length;
  const created = createEmptyProfile(id, `配置 ${idx}`);
  emit("update:draftProfiles", [...props.draftProfiles, created]);
  selectProfile(id);
}

function duplicateSelected() {
  const src = selected.value;
  const id = `profile_${Date.now().toString(36)}`;
  const copy = JSON.parse(JSON.stringify(src)) as ProfileConfig;
  copy.id = id;
  copy.name = `${src.name} 副本`;
  if (src.id === DEFAULT_PROFILE_ID) {
    copy.replaceMode = "replace";
  }
  emit("update:draftProfiles", [...props.draftProfiles, copy]);
  selectProfile(id);
}

function deleteSelected() {
  if (props.isSelectedDefault) return;
  const id = selected.value.id;
  emit(
    "update:draftProfiles",
    props.draftProfiles.filter((p) => p.id !== id),
  );
  if (props.activeProfileId === id) {
    emit("update:activeProfileId", DEFAULT_PROFILE_ID);
  }
  if (props.globalProfileId === id) {
    emit("update:globalProfileId", DEFAULT_PROFILE_ID);
  }
  selectProfile(DEFAULT_PROFILE_ID);
}

function resetDefault() {
  const fresh = createDefaultProfile();
  const next = props.draftProfiles.map((p) => (p.id === DEFAULT_PROFILE_ID ? fresh : p));
  emit("update:draftProfiles", next);
  emit("flash", "ok", "已重置 default 配置为默认值（保存后生效）");
}

function exportCurrentProfile() {
  const json = exportProfilesToJson([selected.value], {
    includeApiKey: includeApiKeyOnExport.value,
  });
  downloadJson(`profile-${selected.value.id}.json`, json);
}

function exportAllProfiles() {
  const json = exportProfilesToJson(props.draftProfiles, {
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
        props.draftProfiles.some((existing) => existing.id === p.id),
    );
    let strategy: "overwrite" | "copy" = "overwrite";
    if (hasConflict) {
      const overwrite = await props.requestConfirm(
        "检测到同 ID 的配置文件，是否覆盖原配置？选择「保留为副本」则新建副本导入。",
        "覆盖原配置",
        "保留为副本",
      );
      strategy = overwrite ? "overwrite" : "copy";
    }
    emit(
      "update:draftProfiles",
      mergeImportedProfiles(props.draftProfiles, imported, strategy),
    );
    emit("flash", "ok", `成功导入 ${imported.length} 个配置文件（保存后生效）`);
  } catch (err) {
    emit("flash", "err", err instanceof Error ? err.message : "导入失败");
  }
}

async function runApiTest() {
  testing.value = true;
  testResult.value = null;
  try {
    const res = await testApi(props.resolvedSelected, store.getPromptContext());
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
</script>

<template>
  <div class="tab-body profiles-layout">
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
          @click="selectProfile(p.id)"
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
          <strong>{{ selected.name }}</strong>
          <span v-if="!isSelectedDefault" class="inherit-hint">
            留空字段将自动继承 default 配置
          </span>
        </div>
        <div class="editor-top-btns">
          <button
            v-if="selected.id !== activeProfileId"
            class="btn-sm primary"
            @click="emit('update:activeProfileId', selected.id)"
          >
            设为当前使用
          </button>
          <button
            v-if="selected.id !== globalProfileId"
            class="btn-sm"
            @click="emit('update:globalProfileId', selected.id)"
          >
            设为新视频默认
          </button>
          <button v-if="isSelectedDefault" class="btn-sm" @click="resetDefault">
            恢复默认
          </button>
        </div>
      </div>

      <div class="form-grid">
        <label class="field">
          <span>配置名称</span>
          <input v-model="selected.name" type="text" :disabled="isSelectedDefault" />
        </label>

        <label class="field">
          <span>模型 (model)</span>
          <input
            v-model="selected.model"
            type="text"
            :placeholder="
              isSelectedDefault ? 'jev-latest' : `继承 default: ${resolvedDefault.model}`
            "
          />
        </label>

        <label class="field full">
          <span>接口地址 (Base URL)</span>
          <input
            v-model="selected.baseUrl"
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
              v-model="selected.apiKey"
              :type="showApiKey ? 'text' : 'password'"
              :placeholder="
                isSelectedDefault
                  ? '填写 API Key'
                  : resolvedDefault.apiKey
                    ? '留空则继承 default 的 API Key'
                    : '填写 API Key'
              "
            />
            <button type="button" class="btn-sm" @click="showApiKey = !showApiKey">
              {{ showApiKey ? "隐藏" : "显示" }}
            </button>
          </div>
        </label>

        <label class="field">
          <span>认证请求头（可选）</span>
          <input
            v-model="selected.authHeader"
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
            v-model="selected.authPrefix"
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
            v-model="selected.extraHeaders"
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
            v-model="selected.systemPrompt"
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
            v-model="selected.question"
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
              v-if="!isSelectedDefault && selected.hideThreshold != null"
              type="button"
              class="link-clear"
              @click="selected.hideThreshold = null"
            >
              清空(继承)
            </button>
          </span>
          <div class="threshold-row">
            <input
              v-model.number="selected.hideThreshold"
              type="number"
              min="0"
              max="1"
              step="0.01"
              :placeholder="
                isSelectedDefault ? '0.7' : `继承: ${resolvedDefault.hideThreshold}`
              "
            />
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              :value="resolvedSelected.hideThreshold"
              @input="
                selected.hideThreshold = Number(
                  ($event.target as HTMLInputElement).value,
                )
              "
            />
          </div>
        </label>

        <label class="field">
          <span>动态决策窗口（秒，0 = 整集）</span>
          <input
            v-model.number="selected.dynamicWindowSeconds"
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
            v-model.number="selected.batchSize"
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
            v-model.number="selected.concurrency"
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
            v-model.number="selected.requestTimeoutSeconds"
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
          <select v-model="selected.replaceMode">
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

        <label v-if="selected.replaceMode === 'replace'" class="field full">
          <span>替换占位文本</span>
          <input v-model="selected.replaceText" type="text" placeholder="<已屏蔽>" />
        </label>

        <label class="field">
          <span>输入单价（每 1M Tokens，用于估算）</span>
          <input
            v-model.number="selected.inputPricePerMillion"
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
          <select v-model="selected.currency">
            <option v-if="!isSelectedDefault" :value="null">
              继承 default ({{ resolvedDefault.currency }})
            </option>
            <option value="USD">USD ($)</option>
            <option value="CNY">CNY (¥)</option>
          </select>
        </label>
      </div>

      <div class="test-row">
        <button type="button" class="btn-sm" :disabled="testing" @click="runApiTest">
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
</template>

<style scoped>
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
.btn-sm.danger {
  color: #dc2626;
  border-color: #fecaca;
}
.btn-sm:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
