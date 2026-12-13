import type { AnalysisStats, Currency } from "./types";

export function emptyStats(currency: Currency = "USD"): AnalysisStats {
  return {
    requestCount: 0,
    retryCount: 0,
    inputTokens: 0,
    apiCostUsd: null,
    estimatedCost: null,
    currency,
    costSource: "none",
  };
}

export function computeCost(
  inputTokens: number,
  apiCostUsd: number | null,
  inputPricePerMillion: number | null,
  currency: Currency,
): { costSource: "api" | "estimated" | "none"; amount: number | null; currency: Currency } {
  if (apiCostUsd !== null && Number.isFinite(apiCostUsd) && apiCostUsd >= 0) {
    return { costSource: "api", amount: apiCostUsd, currency: "USD" };
  }
  if (
    inputPricePerMillion !== null &&
    Number.isFinite(inputPricePerMillion) &&
    inputPricePerMillion > 0
  ) {
    return {
      costSource: "estimated",
      amount: (Math.max(0, inputTokens) / 1_000_000) * inputPricePerMillion,
      currency,
    };
  }
  return { costSource: "none", amount: null, currency };
}

export function finalizeStats(
  partial: {
    requestCount: number;
    retryCount: number;
    inputTokens: number;
    apiCostUsd: number | null;
  },
  inputPricePerMillion: number | null,
  currency: Currency,
): AnalysisStats {
  const computed = computeCost(
    partial.inputTokens,
    partial.apiCostUsd,
    inputPricePerMillion,
    currency,
  );
  return {
    requestCount: partial.requestCount,
    retryCount: partial.retryCount,
    inputTokens: partial.inputTokens,
    apiCostUsd: computed.costSource === "api" ? computed.amount : null,
    estimatedCost: computed.costSource === "estimated" ? computed.amount : null,
    currency: computed.currency,
    costSource: computed.costSource,
  };
}

export function formatAmount(amount: number, currency: Currency): string {
  const symbol = currency === "CNY" ? "¥" : "$";
  if (amount === 0) return `${symbol}0.0000`;
  if (amount < 0.01) {
    const decimals = Math.min(10, Math.max(4, -Math.floor(Math.log10(amount)) + 3));
    const trimmed = amount.toFixed(decimals).replace(/\.?0+$/, "");
    return `${symbol}${trimmed}`;
  }
  return `${symbol}${amount.toFixed(3)}`;
}

export function formatCost(stats: AnalysisStats): string {
  if (stats.costSource === "api" && stats.apiCostUsd !== null) {
    return `${formatAmount(stats.apiCostUsd, "USD")} (平台)`;
  }
  if (stats.costSource === "estimated" && stats.estimatedCost !== null) {
    return `${formatAmount(stats.estimatedCost, stats.currency)} (估算)`;
  }
  return "—";
}
