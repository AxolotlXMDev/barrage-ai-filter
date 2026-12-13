export type RuleAction = "force_hide" | "decide" | "force_show";

export type RegexFilterRule = {
  id: string;
  enabled: boolean;
  name?: string;
  type: "regex";
  pattern: string;
  flags: string;
  action: RuleAction;
};

export type LengthFilterRule = {
  id: string;
  enabled: boolean;
  name?: string;
  type: "length";
  min: number | null;
  max: number | null;
  action: RuleAction;
};

export type FilterRule = RegexFilterRule | LengthFilterRule;

export type ReplaceMode = "inherit" | "hide" | "replace";
export type Currency = "CNY" | "USD";

export type ProfileConfig = {
  id: string;
  name: string;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  authHeader?: string;
  authPrefix?: string;
  extraHeaders?: string;
  systemPrompt?: string;
  question?: string;
  hideThreshold?: number | null;
  requestTimeoutSeconds?: number | null;
  batchSize?: number | null;
  concurrency?: number | null;
  replaceMode?: ReplaceMode;
  replaceText?: string;
  inputPricePerMillion?: number | null;
  currency?: Currency | null;
  dynamicWindowSeconds?: number | null;
  rules: FilterRule[];
};

export type ResolvedProfile = {
  id: string;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
  authHeader: string;
  authPrefix: string;
  extraHeaders: string;
  systemPrompt: string;
  question: string;
  hideThreshold: number;
  requestTimeoutSeconds: number;
  batchSize: number;
  concurrency: number;
  replaceMode: "hide" | "replace";
  replaceText: string;
  inputPricePerMillion: number | null;
  currency: Currency;
  dynamicWindowSeconds: number;
  rules: FilterRule[];
};

export type DanmakuSource = "ai" | "rule-hide" | "rule-show" | "pending";

export type DanmakuDecisionItem = {
  text: string;
  time: number;
  source: DanmakuSource;
  probability?: number;
};

export type AnalysisStats = {
  requestCount: number;
  retryCount: number;
  inputTokens: number;
  apiCostUsd: number | null;
  estimatedCost: number | null;
  currency: Currency;
  costSource: "api" | "estimated" | "none";
};

export type VideoAnalysisRecord = {
  version: 2;
  cid: number;
  aid: number;
  url: string;
  title: string;
  duration: number;
  profileId: string;
  profileName: string;
  analyzedAt: number;
  complete: boolean;
  stats: AnalysisStats;
  items: DanmakuDecisionItem[];
};

export type VideoCacheSummary = {
  cid: number;
  aid: number;
  url: string;
  title: string;
  duration: number;
  profileId: string;
  profileName: string;
  analyzedAt: number;
  complete: boolean;
  totalItems: number;
  stats: AnalysisStats;
};

export type Mode = "auto" | "manual";

export type GlobalSettings = {
  activeProfileId: string;
  mode: Mode;
  resumeOnDone: boolean;
  profiles: ProfileConfig[];
};
