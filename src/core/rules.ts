import type { FilterRule, RuleAction } from "./types";

export function validateRegexPattern(
  pattern: string,
  flags = "",
): { ok: true; regex: RegExp } | { ok: false; error: string } {
  if (!pattern) return { ok: false, error: "正则表达式不能为空" };
  try {
    // 剔除 g/y 标志，避免 RegExp.test 因 lastIndex 状态导致匹配结果不稳定。
    const safeFlags = flags.replace(/[gy]/g, "");
    const regex = new RegExp(pattern, safeFlags);
    return { ok: true, regex };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "正则表达式语法无效",
    };
  }
}

export function charLength(text: string): number {
  return [...text.trim()].length;
}

export function matchRule(text: string, rule: FilterRule): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (rule.type === "regex") {
    const validated = validateRegexPattern(rule.pattern, rule.flags);
    if (!validated.ok) return false;
    return validated.regex.test(trimmed);
  }

  if (rule.type === "length") {
    const hasMin = rule.min !== null && Number.isFinite(rule.min);
    const hasMax = rule.max !== null && Number.isFinite(rule.max);
    if (!hasMin && !hasMax) return false;
    const len = charLength(trimmed);
    if (hasMin && len < (rule.min as number)) return false;
    if (hasMax && len > (rule.max as number)) return false;
    return true;
  }

  return false;
}

/**
 * 短路式规则匹配：
 * 1. 先按顺序执行 default 配置中已启用的规则；
 * 2. 若当前不是 default 配置，再按顺序执行当前配置中已启用的规则；
 * 3. 任一规则命中即刻返回其 action，未命中则返回 "decide"。
 */
export function evaluateRules(
  text: string,
  defaultRules: FilterRule[],
  activeRules: FilterRule[],
  isDefaultProfile: boolean,
): { action: RuleAction; matchedRuleId: string | null } {
  for (const rule of defaultRules) {
    if (!rule.enabled) continue;
    if (matchRule(text, rule)) {
      return { action: rule.action, matchedRuleId: rule.id };
    }
  }
  if (!isDefaultProfile) {
    for (const rule of activeRules) {
      if (!rule.enabled) continue;
      if (matchRule(text, rule)) {
        return { action: rule.action, matchedRuleId: rule.id };
      }
    }
  }
  return { action: "decide", matchedRuleId: null };
}
