import {
  DEFAULT_BASE_URL,
  DEFAULT_BATCH_SIZE,
  DEFAULT_CONCURRENCY,
  DEFAULT_HIDE_THRESHOLD,
  DEFAULT_MODEL,
  DEFAULT_REQUEST_TIMEOUT_SECONDS,
  MAX_BATCH_SIZE,
  MAX_CONCURRENCY,
} from "../core/profiles";

export {
  DEFAULT_BASE_URL,
  DEFAULT_BATCH_SIZE,
  DEFAULT_CONCURRENCY,
  DEFAULT_HIDE_THRESHOLD,
  DEFAULT_MODEL,
  DEFAULT_REQUEST_TIMEOUT_SECONDS,
  MAX_BATCH_SIZE,
  MAX_CONCURRENCY,
};

export type ApiConnection = {
  baseUrl?: string;
  model?: string;
  authHeader?: string;
  authPrefix?: string;
  extraHeaders?: string;
};

export type JevApiConfig = ApiConnection & {
  apiKey: string;
  requestTimeoutSeconds: number | null;
  systemPrompt?: string;
  question?: string;
};

export function normalizeBaseUrl(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : DEFAULT_BASE_URL;
}

export function normalizeConnection(config: ApiConnection = {}): Required<ApiConnection> {
  return {
    baseUrl: normalizeBaseUrl(config.baseUrl),
    model:
      typeof config.model === "string" && config.model.trim()
        ? config.model.trim()
        : DEFAULT_MODEL,
    authHeader: typeof config.authHeader === "string" ? config.authHeader.trim() : "",
    authPrefix: typeof config.authPrefix === "string" ? config.authPrefix.trim() : "",
    extraHeaders: typeof config.extraHeaders === "string" ? config.extraHeaders : "",
  };
}

export function resolveJevApi(config: ApiConnection = {}): { endpoint: string; model: string } {
  const value = normalizeConnection(config);
  let url: URL;
  try {
    url = new URL(value.baseUrl);
  } catch {
    throw new Error("Base URL 不是有效的网址");
  }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new Error("Base URL 须使用 HTTP 或 HTTPS，且不能包含账号或锚点");
  }
  if (!value.model) throw new Error("请填写 model");
  return { endpoint: url.href, model: value.model };
}

export function buildApiHeaders(config: JevApiConfig): Record<string, string> {
  const value = normalizeConnection(config);
  const headers = new Headers({ "Content-Type": "application/json" });
  const apiKey = (config.apiKey ?? "").trim();

  if (!value.authHeader && apiKey) {
    try {
      headers.set("Authorization", [value.authPrefix || "Bearer", apiKey].join(" "));
    } catch {
      throw new Error("API Key 格式无效");
    }
  }
  if (value.authHeader) {
    if (!apiKey) throw new Error("请先填写 API Key，或将认证请求头留空");
    try {
      headers.set(
        value.authHeader,
        [value.authPrefix, apiKey].filter(Boolean).join(" "),
      );
    } catch {
      throw new Error("认证请求头或 API Key 格式无效");
    }
  }
  if (value.extraHeaders.trim()) {
    let extra: unknown;
    try {
      extra = JSON.parse(value.extraHeaders);
    } catch {
      throw new Error("额外请求头必须是 JSON 对象");
    }
    if (!extra || typeof extra !== "object" || Array.isArray(extra)) {
      throw new Error("额外请求头必须是 JSON 对象");
    }
    for (const [name, content] of Object.entries(extra)) {
      if (typeof content !== "string") throw new Error("额外请求头的值必须是字符串");
      if (/^(host|cookie|content-length|origin|referer|connection|proxy-|sec-)/i.test(name)) {
        throw new Error("额外请求头包含浏览器保留字段");
      }
      try {
        headers.set(name, content);
      } catch {
        throw new Error("额外请求头格式无效");
      }
    }
  }
  return Object.fromEntries(headers.entries());
}

export function normalizeRequestTimeoutSeconds(value: unknown): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_REQUEST_TIMEOUT_SECONDS;
  return Math.min(600, Math.max(1, Math.floor(seconds)));
}

export function normalizeHideThreshold(value: unknown): number {
  if (value === "" || value === null || value === undefined) return DEFAULT_HIDE_THRESHOLD;
  const threshold = Number(value);
  return Number.isFinite(threshold) ? Math.min(1, Math.max(0, threshold)) : DEFAULT_HIDE_THRESHOLD;
}

export function normalizeBatchSize(value: unknown): number {
  return normalizeCount(value, DEFAULT_BATCH_SIZE, MAX_BATCH_SIZE);
}

export function normalizeConcurrency(value: unknown): number {
  return normalizeCount(value, DEFAULT_CONCURRENCY, MAX_CONCURRENCY);
}

function normalizeCount(value: unknown, fallback: number, max: number): number {
  const count = Number(value);
  return Number.isFinite(count) && count > 0
    ? Math.min(max, Math.max(1, Math.floor(count)))
    : fallback;
}
