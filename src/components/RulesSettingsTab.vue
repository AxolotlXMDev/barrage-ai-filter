<script setup lang="ts">
import { ref } from "vue";
import { validateRegexPattern } from "../core/rules";
import type { FilterRule, ProfileConfig, RuleAction } from "../core/types";

const props = defineProps<{
  defaultProfile: ProfileConfig;
  selectedProfile: ProfileConfig;
  isSelectedDefault: boolean;
}>();

const showDefaultRules = ref(true);

function addRegexRule() {
  props.selectedProfile.rules.push({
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
  props.selectedProfile.rules.push({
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
  const rules = props.selectedProfile.rules;
  const target = index + delta;
  if (target < 0 || target >= rules.length) return;
  const [item] = rules.splice(index, 1);
  rules.splice(target, 0, item);
}

function removeRule(index: number) {
  props.selectedProfile.rules.splice(index, 1);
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
</script>

<template>
  <div class="tab-body rules-body">
    <div class="rules-intro">
      短路顺序：先按顺序匹配 <strong>default</strong> 规则，再匹配当前配置
      <strong>{{ selectedProfile.name }}</strong> 的规则；首个命中立即结束，均未命中则交由决策模型。
    </div>

    <div v-if="!isSelectedDefault" class="default-rules-box">
      <button class="collapse-toggle" @click="showDefaultRules = !showDefaultRules">
        <span>
          {{ showDefaultRules ? "▾" : "▸" }}
          default 优先规则（只读，共
          {{ defaultProfile.rules.filter((r) => r.enabled).length }} 条启用）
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
</template>

<style scoped>
.tab-body {
  flex: 1;
  overflow: hidden;
  display: flex;
}
.rules-body {
  flex-direction: column;
  overflow-y: auto;
  padding: 14px 18px;
  gap: 12px;
}
.rules-intro {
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
.rules-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
}
.rules-add-btns {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}
.rules-list {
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
.btn-sm.primary {
  background: #00a1d6;
  border-color: #00a1d6;
  color: #fff;
}
.btn-sm.primary:hover:not(:disabled) {
  background: #0091c2;
}
.btn-xs {
  padding: 2px 6px;
  border: 1px solid #d9dee6;
  background: #fff;
  border-radius: 4px;
  font-size: 11px;
  cursor: pointer;
}
.btn-xs.danger {
  color: #dc2626;
  border-color: #fecaca;
}
.btn-xs:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.empty-tip {
  text-align: center;
  color: #8a919f;
  padding: 20px 0;
}
</style>
