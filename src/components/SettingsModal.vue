<script setup lang="ts">
import { computed, ref, watch } from "vue";
import {
  createDefaultProfile,
  DEFAULT_PROFILE_ID,
  resolveDefaultProfile,
  resolveProfile,
} from "../core/profiles";
import type { ProfileConfig } from "../core/types";
import { store } from "../services/state";
import CacheSettingsTab from "./CacheSettingsTab.vue";
import ProfileSettingsTab from "./ProfileSettingsTab.vue";
import RulesSettingsTab from "./RulesSettingsTab.vue";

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
const cacheCount = ref<number | null>(null);

const statusMsg = ref<{ type: "ok" | "err"; text: string } | null>(null);

type ConfirmState = {
  message: string;
  confirmText: string;
  cancelText: string;
  resolve: (value: boolean) => void;
};
const confirmDialog = ref<ConfirmState | null>(null);

function requestConfirm(
  message: string,
  confirmText = "确定",
  cancelText = "取消",
): Promise<boolean> {
  if (confirmDialog.value) {
    confirmDialog.value.resolve(false);
  }
  return new Promise((resolve) => {
    confirmDialog.value = { message, confirmText, cancelText, resolve };
  });
}

function answerConfirm(result: boolean) {
  const current = confirmDialog.value;
  confirmDialog.value = null;
  current?.resolve(result);
}

function cloneProfiles(list: ProfileConfig[]): ProfileConfig[] {
  return JSON.parse(JSON.stringify(list)) as ProfileConfig[];
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) {
      if (confirmDialog.value) answerConfirm(false);
      return;
    }
    const s = store.get();
    draftProfiles.value = cloneProfiles(s.profiles);
    activeProfileId.value = s.activeProfileId;
    globalProfileId.value = s.globalProfileId;
    selectedId.value = s.activeProfileId;
    resumeOnDone.value = s.resumeOnDone;
    statusMsg.value = null;
    cacheCount.value = null;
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

async function saveAndClose() {
  await store.saveSettings({
    profiles: draftProfiles.value,
    activeProfileId: activeProfileId.value,
    globalProfileId: globalProfileId.value,
    resumeOnDone: resumeOnDone.value,
  });
  emit("close");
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
              分析缓存{{ cacheCount !== null ? ` (${cacheCount})` : "" }}
            </button>
          </nav>
        </div>
        <button class="icon-btn" @click="emit('close')" aria-label="关闭">✕</button>
      </header>

      <div v-if="statusMsg" class="flash-bar" :class="statusMsg.type">
        <span>{{ statusMsg.text }}</span>
        <button @click="statusMsg = null">✕</button>
      </div>

      <ProfileSettingsTab
        v-if="activeTab === 'profiles'"
        v-model:draft-profiles="draftProfiles"
        v-model:selected-id="selectedId"
        v-model:active-profile-id="activeProfileId"
        v-model:global-profile-id="globalProfileId"
        :selected-profile="selectedProfile"
        :is-selected-default="isSelectedDefault"
        :resolved-default="resolvedDefault"
        :resolved-selected="resolvedSelected"
        :request-confirm="requestConfirm"
        @flash="setFlash"
      />

      <RulesSettingsTab
        v-else-if="activeTab === 'rules'"
        :default-profile="defaultProfile"
        :selected-profile="selectedProfile"
        :is-selected-default="isSelectedDefault"
      />

      <CacheSettingsTab
        v-else
        :request-confirm="requestConfirm"
        @flash="setFlash"
        @count-change="cacheCount = $event"
      />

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

      <div
        v-if="confirmDialog"
        class="confirm-overlay"
        @click.self="answerConfirm(false)"
      >
        <div class="confirm-box" role="alertdialog" aria-modal="true">
          <p class="confirm-msg">{{ confirmDialog.message }}</p>
          <div class="confirm-actions">
            <button class="btn-sm" @click="answerConfirm(false)">
              {{ confirmDialog.cancelText }}
            </button>
            <button class="btn-sm primary" @click="answerConfirm(true)">
              {{ confirmDialog.confirmText }}
            </button>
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
  z-index: 2147483644;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}
.baf-settings-modal {
  position: relative;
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
.confirm-overlay {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.35);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 10;
}
.confirm-box {
  width: min(360px, 88%);
  background: #fff;
  border-radius: 10px;
  padding: 16px 18px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.2);
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.confirm-msg {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: #1f2329;
}
.confirm-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
</style>
