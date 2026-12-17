import type { FilterRule, RuleAction } from "./types";

export type CompiledRule =
  | { id: string; action: RuleAction; type: "regex"; regex: RegExp }
  | {
      id: string;
      action: RuleAction;
      type: "length";
      min: number | null;
      max: number | null;
    };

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

/** 预编译已启用且合法的规则，避免对每条弹幕重复 new RegExp()。 */
export function compileRules(rules: FilterRule[]): CompiledRule[] {
  const compiled: CompiledRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (rule.type === "regex") {
      const validated = validateRegexPattern(rule.pattern, rule.flags);
      if (validated.ok) {
        compiled.push({
          id: rule.id,
          action: rule.action,
          type: "regex",
          regex: validated.regex,
        });
      }
      continue;
    }
    if (rule.type === "length") {
      const hasMin = rule.min !== null && Number.isFinite(rule.min);
      const hasMax = rule.max !== null && Number.isFinite(rule.max);
      if (!hasMin && !hasMax) continue;
      compiled.push({
        id: rule.id,
        action: rule.action,
        type: "length",
        min: hasMin ? (rule.min as number) : null,
        max: hasMax ? (rule.max as number) : null,
      });
    }
  }
  return compiled;
}

function matchCompiledRule(trimmed: string, rule: CompiledRule): boolean {
  if (rule.type === "regex") {
    return rule.regex.test(trimmed);
  }
  const len = charLength(trimmed);
  if (rule.min !== null && len < rule.min) return false;
  if (rule.max !== null && len > rule.max) return false;
  return true;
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

/** 使用预编译规则执行短路匹配（批量热路径）。 */
export function evaluateCompiledRules(
  text: string,
  defaultRules: CompiledRule[],
  activeRules: CompiledRule[],
  isDefaultProfile: boolean,
): { action: RuleAction; matchedRuleId: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { action: "decide", matchedRuleId: null };

  for (const rule of defaultRules) {
    if (matchCompiledRule(trimmed, rule)) {
      return { action: rule.action, matchedRuleId: rule.id };
    }
  }
  if (!isDefaultProfile) {
    for (const rule of activeRules) {
      if (matchCompiledRule(trimmed, rule)) {
        return { action: rule.action, matchedRuleId: rule.id };
      }
    }
  }
  return { action: "decide", matchedRuleId: null };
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
  return evaluateCompiledRules(
    text,
    compileRules(defaultRules),
    isDefaultProfile ? [] : compileRules(activeRules),
    isDefaultProfile,
  );
}
