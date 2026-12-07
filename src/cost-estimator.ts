import type { ModelSpec, ReasoningEffort, SwitchCostEstimate } from "./types.js";

const EFFORT_PRIOR_OUTPUT_TOKENS: Record<ReasoningEffort, number> = {
  low: 250,
  medium: 600,
  high: 1800,
};

export function estimateSwitchCost(params: {
  currentModel: ModelSpec;
  candidateModel: ModelSpec;
  prefixTokens: number;
  secondsSinceLastCall: number;
  compactedSinceLastCall: boolean;
  targetEffort: ReasoningEffort;
  rollingAvgOutputTokens?: number;
}): SwitchCostEstimate {
  const {
    currentModel,
    candidateModel,
    prefixTokens,
    secondsSinceLastCall,
    compactedSinceLastCall,
    targetEffort,
    rollingAvgOutputTokens,
  } = params;

  const priorOutput = EFFORT_PRIOR_OUTPUT_TOKENS[targetEffort];
  const expectedOutputTokens =
    rollingAvgOutputTokens !== undefined
      ? Math.round(0.5 * priorOutput + 0.5 * rollingAvgOutputTokens)
      : priorOutput;

  const cacheWarm =
    !compactedSinceLastCall &&
    prefixTokens >= currentModel.minCacheableTokens &&
    secondsSinceLastCall <= currentModel.cacheTtlSeconds;

  const stayInputRate = cacheWarm ? currentModel.cachedReadPerMTok : currentModel.inputPerMTok;
  const stayCostUsd =
    (prefixTokens / 1_000_000) * stayInputRate +
    (expectedOutputTokens / 1_000_000) * currentModel.outputPerMTok;

  const switchInputRate =
    prefixTokens >= candidateModel.minCacheableTokens
      ? candidateModel.cacheWritePerMTok
      : candidateModel.inputPerMTok;
  const switchCostUsd =
    (prefixTokens / 1_000_000) * switchInputRate +
    (expectedOutputTokens / 1_000_000) * candidateModel.outputPerMTok;

  return {
    prefixTokens,
    cacheWarm,
    stayCostUsd: Number(stayCostUsd.toFixed(6)),
    switchCostUsd: Number(switchCostUsd.toFixed(6)),
    worthSwitching: switchCostUsd <= stayCostUsd * 1.5,
  };
}