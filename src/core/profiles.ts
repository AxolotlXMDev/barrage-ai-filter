import type {
  Currency,
  FilterRule,
  ProfileConfig,
  ReplaceMode,
  ResolvedProfile,
  RuleAction,
} from "./types";

export const DEFAULT_PROFILE_ID = "default";
export const DEFAULT_BASE_URL = "https://api.typesafe.ai/v1/systemone";
export const DEFAULT_MODEL = "jev-latest";
export const DEFAULT_SYSTEM_PROMPT = `你是一个 B 站弹幕 AI 过滤器，需要根据预设规则判断单条弹幕是否应当被屏蔽。
你看不到视频画面，只能根据单条弹幕的文字内容进行独立判断。
请严格依据过滤目标进行客观评估，避免误伤正常讨论、情绪表达与合理互动。`;
export const DEFAULT_QUESTION = "这条弹幕是否应该被屏蔽？";
export const DEFAULT_HIDE_THRESHOLD = 0.7;
export const DEFAULT_REQUEST_TIMEOUT_SECONDS = 60;
export const DEFAULT_BATCH_SIZE = 1000;
export const MAX_BATCH_SIZE = 1000;
export const DEFAULT_CONCURRENCY = 10;
export const MAX_CONCURRENCY = 16;
export const DEFAULT_REPLACE_TEXT = "<已屏蔽>";
export const DEFAULT_CURRENCY: Currency = "USD";
export const DEFAULT_DYNAMIC_WINDOW_SECONDS = 0;

export function createDefaultProfile(): ProfileConfig {
  return {
    id: DEFAULT_PROFILE_ID,
    name: "default",
    baseUrl: DEFAULT_BASE_URL,
    model: DEFAULT_MODEL,
    apiKey: "",
    authHeader: "",
    authPrefix: "",
    extraHeaders: "",
    systemPrompt: DEFAULT_SYSTEM_PROMPT,
    question: DEFAULT_QUESTION,
    hideThreshold: DEFAULT_HIDE_THRESHOLD,
    requestTimeoutSeconds: DEFAULT_REQUEST_TIMEOUT_SECONDS,
    batchSize: DEFAULT_BATCH_SIZE,
    concurrency: DEFAULT_CONCURRENCY,
    replaceMode: "replace",
    replaceText: DEFAULT_REPLACE_TEXT,
    inputPricePerMillion: null,
    currency: DEFAULT_CURRENCY,
    dynamicWindowSeconds: DEFAULT_DYNAMIC_WINDOW_SECONDS,
    rules: [],
  };
}

export function createEmptyProfile(id: string, name: string): ProfileConfig {
  return {
    id,
    name,
    baseUrl: "",
    model: "",
    apiKey: "",
    authHeader: "",
    authPrefix: "",
    extraHeaders: "",
    systemPrompt: "",
    question: "",
    hideThreshold: null,
    requestTimeoutSeconds: null,
    batchSize: null,
    concurrency: null,
    replaceMode: "inherit",
    replaceText: "",
    inputPricePerMillion: null,
    currency: null,
    dynamicWindowSeconds: null,
    rules: [],
  };
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function finiteNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function clampThreshold(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clampTimeout(value: number): number {
  return Math.min(600, Math.max(1, Math.floor(value)));
}

function clampCount(value: number, max: number): number {
  return Math.min(max, Math.max(1, Math.floor(value)));
}

function clampNonNegativeInt(value: number): number {
  return Math.max(0, Math.floor(value));
}

/** 将 default 配置解析为完整兜底配置。 */
export function resolveDefaultProfile(defaultProfile: ProfileConfig): ResolvedProfile {
  const base = createDefaultProfile();
  const replaceMode: "hide" | "replace" =
    defaultProfile.replaceMode === "hide" ? "hide" : "replace";
  const replaceText =
    replaceMode === "hide"
      ? ""
      : typeof defaultProfile.replaceText === "string"
        ? defaultProfile.replaceText
        : DEFAULT_REPLACE_TEXT;

  const rawPrice = finiteNumber(defaultProfile.inputPricePerMillion);
  const rawThreshold = finiteNumber(defaultProfile.hideThreshold);
  const rawTimeout = finiteNumber(defaultProfile.requestTimeoutSeconds);
  const rawBatch = finiteNumber(defaultProfile.batchSize);
  const rawConcurrency = finiteNumber(defaultProfile.concurrency);
  const rawWindow = finiteNumber(defaultProfile.dynamicWindowSeconds);

  return {
    id: DEFAULT_PROFILE_ID,
    name: nonEmptyString(defaultProfile.name) ?? "default",
    baseUrl: nonEmptyString(defaultProfile.baseUrl) ?? base.baseUrl!,
    model: nonEmptyString(defaultProfile.model) ?? base.model!,
    apiKey: nonEmptyString(defaultProfile.apiKey) ?? "",
    authHeader: nonEmptyString(defaultProfile.authHeader) ?? "",
    authPrefix: nonEmptyString(defaultProfile.authPrefix) ?? "",
    extraHeaders: nonEmptyString(defaultProfile.extraHeaders) ?? "",
    systemPrompt: nonEmptyString(defaultProfile.systemPrompt) ?? base.systemPrompt!,
    question: nonEmptyString(defaultProfile.question) ?? base.question!,
    hideThreshold:
      rawThreshold !== null ? clampThreshold(rawThreshold) : DEFAULT_HIDE_THRESHOLD,
    requestTimeoutSeconds:
      rawTimeout !== null && rawTimeout > 0
        ? clampTimeout(rawTimeout)
        : DEFAULT_REQUEST_TIMEOUT_SECONDS,
    batchSize:
      rawBatch !== null && rawBatch > 0
        ? clampCount(rawBatch, MAX_BATCH_SIZE)
        : DEFAULT_BATCH_SIZE,
    concurrency:
      rawConcurrency !== null && rawConcurrency > 0
        ? clampCount(rawConcurrency, MAX_CONCURRENCY)
        : DEFAULT_CONCURRENCY,
    replaceMode,
    replaceText,
    inputPricePerMillion: rawPrice !== null && rawPrice >= 0 ? rawPrice : null,
    currency:
      defaultProfile.currency === "CNY" || defaultProfile.currency === "USD"
        ? defaultProfile.currency
        : DEFAULT_CURRENCY,
    dynamicWindowSeconds:
      rawWindow !== null ? clampNonNegativeInt(rawWindow) : DEFAULT_DYNAMIC_WINDOW_SECONDS,
    rules: Array.isArray(defaultProfile.rules) ? defaultProfile.rules : [],
  };
}

/** 解析当前配置文件，留空字段按规则继承 default 配置。 */
export function resolveProfile(
  profile: ProfileConfig,
  defaultProfile: ProfileConfig,
): ResolvedProfile {
  const resolvedDefault = resolveDefaultProfile(defaultProfile);
  if (profile.id === DEFAULT_PROFILE_ID) return resolvedDefault;

  const rawPrice = finiteNumber(profile.inputPricePerMillion);
  const rawThreshold = finiteNumber(profile.hideThreshold);
  const rawTimeout = finiteNumber(profile.requestTimeoutSeconds);
  const rawBatch = finiteNumber(profile.batchSize);
  const rawConcurrency = finiteNumber(profile.concurrency);
  const rawWindow = finiteNumber(profile.dynamicWindowSeconds);

  let replaceMode: "hide" | "replace";
  let replaceText: string;
  if (profile.replaceMode === "hide") {
    replaceMode = "hide";
    replaceText = "";
  } else if (profile.replaceMode === "replace") {
    replaceMode = "replace";
    replaceText = typeof profile.replaceText === "string" ? profile.replaceText : "";
  } else {
    replaceMode = resolvedDefault.replaceMode;
    replaceText = resolvedDefault.replaceText;
  }

  return {
    id: profile.id,
    name: nonEmptyString(profile.name) ?? profile.id,
    baseUrl: nonEmptyString(profile.baseUrl) ?? resolvedDefault.baseUrl,
    model: nonEmptyString(profile.model) ?? resolvedDefault.model,
    apiKey: nonEmptyString(profile.apiKey) ?? resolvedDefault.apiKey,
    authHeader: nonEmptyString(profile.authHeader) ?? resolvedDefault.authHeader,
    authPrefix: nonEmptyString(profile.authPrefix) ?? resolvedDefault.authPrefix,
    extraHeaders: nonEmptyString(profile.extraHeaders) ?? resolvedDefault.extraHeaders,
    systemPrompt: nonEmptyString(profile.systemPrompt) ?? resolvedDefault.systemPrompt,
    question: nonEmptyString(profile.question) ?? resolvedDefault.question,
    hideThreshold:
      rawThreshold !== null ? clampThreshold(rawThreshold) : resolvedDefault.hideThreshold,
    requestTimeoutSeconds:
      rawTimeout !== null && rawTimeout > 0
        ? clampTimeout(rawTimeout)
        : resolvedDefault.requestTimeoutSeconds,
    batchSize:
      rawBatch !== null && rawBatch > 0
        ? clampCount(rawBatch, MAX_BATCH_SIZE)
        : resolvedDefault.batchSize,
    concurrency:
      rawConcurrency !== null && rawConcurrency > 0
        ? clampCount(rawConcurrency, MAX_CONCURRENCY)
        : resolvedDefault.concurrency,
    replaceMode,
    replaceText,
    inputPricePerMillion:
      rawPrice !== null && rawPrice >= 0 ? rawPrice : resolvedDefault.inputPricePerMillion,
    currency:
      profile.currency === "CNY" || profile.currency === "USD"
        ? profile.currency
        : resolvedDefault.currency,
    dynamicWindowSeconds:
      rawWindow !== null
        ? clampNonNegativeInt(rawWindow)
        : resolvedDefault.dynamicWindowSeconds,
    rules: Array.isArray(profile.rules) ? profile.rules : [],
  };
}

export function ensureProfilesValid(profiles: ProfileConfig[]): ProfileConfig[] {
  const byId = new Map<string, ProfileConfig>();
  for (const raw of profiles) {
    if (!raw || typeof raw !== "object") continue;
    const norm = normalizeProfileInput(raw);
    if (!byId.has(norm.id)) byId.set(norm.id, norm);
  }
  const def = byId.get(DEFAULT_PROFILE_ID) ?? createDefaultProfile();
  def.id = DEFAULT_PROFILE_ID;
  def.name = "default";
  if (def.replaceMode === "inherit" || !def.replaceMode) def.replaceMode = "replace";
  byId.delete(DEFAULT_PROFILE_ID);
  return [def, ...byId.values()];
}

const VALID_ACTIONS = new Set<RuleAction>(["force_hide", "decide", "force_show"]);

function normalizeRule(raw: unknown, fallbackIndex: number): FilterRule {
  if (!raw || typeof raw !== "object") {
    throw new Error(`第 ${fallbackIndex + 1} 条规则格式无效`);
  }
  const r = raw as Record<string, unknown>;
  const id = nonEmptyString(r.id) ?? `rule_${Date.now()}_${fallbackIndex}`;
  const enabled = typeof r.enabled === "boolean" ? r.enabled : true;
  const name = typeof r.name === "string" ? r.name : undefined;
  const action = VALID_ACTIONS.has(r.action as RuleAction)
    ? (r.action as RuleAction)
    : (() => {
        throw new Error(`规则 "${id}" 的 action 无效`);
      })();

  if (r.type === "regex") {
    if (typeof r.pattern !== "string") throw new Error(`正则规则 "${id}" 缺少 pattern`);
    return {
      id,
      enabled,
      name,
      type: "regex",
      pattern: r.pattern,
      flags: typeof r.flags === "string" ? r.flags : "",
      action,
    };
  }
  if (r.type === "length") {
    const min = finiteNumber(r.min);
    const max = finiteNumber(r.max);
    return {
      id,
      enabled,
      name,
      type: "length",
      min: min !== null ? Math.max(0, Math.floor(min)) : null,
      max: max !== null ? Math.max(0, Math.floor(max)) : null,
      action,
    };
  }
  throw new Error(`规则 "${id}" 的类型无效`);
}

export function normalizeProfileInput(raw: unknown): ProfileConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("配置文件必须是 JSON 对象");
  }
  const p = raw as Record<string, unknown>;
  const id = nonEmptyString(p.id);
  const name = nonEmptyString(p.name);
  if (!id) throw new Error("配置文件缺少有效的 id");
  if (!name) throw new Error(`配置文件 "${id}" 缺少有效的 name`);

  const rulesRaw = Array.isArray(p.rules) ? p.rules : [];
  const rules = rulesRaw.map((rule, idx) => normalizeRule(rule, idx));

  const replaceMode: ReplaceMode =
    p.replaceMode === "hide" || p.replaceMode === "replace" || p.replaceMode === "inherit"
      ? p.replaceMode
      : id === DEFAULT_PROFILE_ID
        ? "replace"
        : "inherit";

  const currency: Currency | null =
    p.currency === "CNY" || p.currency === "USD" ? p.currency : null;

  return {
    id,
    name: id === DEFAULT_PROFILE_ID ? "default" : name,
    baseUrl: typeof p.baseUrl === "string" ? p.baseUrl : "",
    model: typeof p.model === "string" ? p.model : "",
    apiKey: typeof p.apiKey === "string" ? p.apiKey : "",
    authHeader: typeof p.authHeader === "string" ? p.authHeader : "",
    authPrefix: typeof p.authPrefix === "string" ? p.authPrefix : "",
    extraHeaders: typeof p.extraHeaders === "string" ? p.extraHeaders : "",
    systemPrompt: typeof p.systemPrompt === "string" ? p.systemPrompt : "",
    question: typeof p.question === "string" ? p.question : "",
    hideThreshold: finiteNumber(p.hideThreshold),
    requestTimeoutSeconds: finiteNumber(p.requestTimeoutSeconds),
    batchSize: finiteNumber(p.batchSize),
    concurrency: finiteNumber(p.concurrency),
    replaceMode,
    replaceText: typeof p.replaceText === "string" ? p.replaceText : "",
    inputPricePerMillion: finiteNumber(p.inputPricePerMillion),
    currency,
    dynamicWindowSeconds: finiteNumber(p.dynamicWindowSeconds),
    rules,
  };
}

export type ProfilesExportPayload = {
  format: "barrage-ai-filter-profiles";
  version: 2;
  exportedAt: number;
  profiles: ProfileConfig[];
};

export function exportProfilesToJson(
  profiles: ProfileConfig[],
  opts: { includeApiKey: boolean },
): string {
  const payload: ProfilesExportPayload = {
    format: "barrage-ai-filter-profiles",
    version: 2,
    exportedAt: Date.now(),
    profiles: profiles.map((profile) => ({
      ...profile,
      apiKey: opts.includeApiKey ? (profile.apiKey ?? "") : "",
      rules: profile.rules.map((r) => ({ ...r })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function parseImportedProfiles(jsonText: string): ProfileConfig[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("配置文件 JSON 格式无效");
  }

  let rawList: unknown[];
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.profiles)) {
      rawList = obj.profiles;
    } else if (obj.profile && typeof obj.profile === "object") {
      rawList = [obj.profile];
    } else if (typeof obj.id === "string") {
      rawList = [obj];
    } else {
      throw new Error("未找到有效的配置文件列表");
    }
  } else {
    throw new Error("配置文件内容必须是 JSON 对象或数组");
  }

  if (rawList.length === 0) throw new Error("导入的配置文件列表为空");
  return rawList.map((item) => normalizeProfileInput(item));
}

export function mergeImportedProfiles(
  existing: ProfileConfig[],
  imported: ProfileConfig[],
  conflictStrategy: "overwrite" | "copy",
): ProfileConfig[] {
  const result = ensureProfilesValid(existing).map((p) => ({
    ...p,
    rules: [...p.rules],
  }));

  for (const item of imported) {
    if (item.id === DEFAULT_PROFILE_ID) {
      result[0] = {
        ...item,
        id: DEFAULT_PROFILE_ID,
        name: "default",
        replaceMode: item.replaceMode === "hide" ? "hide" : "replace",
      };
      continue;
    }
    const existingIdx = result.findIndex((p) => p.id === item.id);
    if (existingIdx === -1) {
      result.push(item);
    } else if (conflictStrategy === "overwrite") {
      result[existingIdx] = item;
    } else {
      let suffix = 1;
      let nextId = `${item.id}_copy_${suffix}`;
      while (result.some((p) => p.id === nextId)) {
        suffix++;
        nextId = `${item.id}_copy_${suffix}`;
      }
      result.push({ ...item, id: nextId, name: `${item.name} (导入)` });
    }
  }
  return ensureProfilesValid(result);
}
