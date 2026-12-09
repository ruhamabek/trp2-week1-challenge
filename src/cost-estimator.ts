import type { DecisionTraceRecord, ModelSpec, ReasoningEffort, SwitchCostEstimate } from "./types.js";

const EFFORT_PRIOR_OUTPUT_TOKENS: Record<ReasoningEffort, number> = {
  low: 250,
  medium: 600,
  high: 1800,
};

/**
 * Determine whether the current prompt prefix is expected to hit a warm provider cache.
 */
export function isCacheWarm(params: {
  model: ModelSpec;
  prefixTokens: number;
  secondsSinceLastCall: number;
  compactedSinceLastCall: boolean;
}): boolean {
  return (
    !params.compactedSinceLastCall &&
    params.prefixTokens >= params.model.minCacheableTokens &&
    params.secondsSinceLastCall <= params.model.cacheTtlSeconds
  );
}

/**
 * Calculate modeled USD cost from provider-reported token counts.
 */
export function calculateTokenCostUsd(
  spec: ModelSpec,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number
): number {
  const safeCached = Math.max(0, Math.min(inputTokens, cachedInputTokens));
  const uncachedInput = Math.max(0, inputTokens - safeCached);
  const total =
    (uncachedInput / 1_000_000) * spec.inputPerMTok +
    (safeCached / 1_000_000) * spec.cachedReadPerMTok +
    (outputTokens / 1_000_000) * spec.outputPerMTok;
  return Number(total.toFixed(6));
}

/**
 * Estimate next-call cost for staying on the active model vs switching to a candidate model.
 */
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

  const cacheWarm = isCacheWarm({
    model: currentModel,
    prefixTokens,
    secondsSinceLastCall,
    compactedSinceLastCall,
  });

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

/**
 * Estimate what staying pinned to Configuration A's frontier model would have cost
 * across the observed decision sequence, accounting for cold starts and compactions.
 */
export function estimatePinnedFrontierCostUsd(
  frontierSpec: ModelSpec,
  decisions: DecisionTraceRecord[]
): number {
  let prevTurnWarmEligible = false;
  return decisions.reduce((acc, d) => {
    const inTok = d.reportedUsage?.inputTokens ?? d.costEstimate.prefixTokens;
    const outTok = d.reportedUsage?.outputTokens ?? EFFORT_PRIOR_OUTPUT_TOKENS[d.chosenEffort];
    const warm =
      d.routingLevel === "turn" &&
      prevTurnWarmEligible &&
      !d.engineInputs.compactedSinceLastCall &&
      inTok >= frontierSpec.minCacheableTokens &&
      d.engineInputs.secondsSinceLastCall <= frontierSpec.cacheTtlSeconds;
    const inRate = warm ? frontierSpec.cachedReadPerMTok : frontierSpec.inputPerMTok;
    if (d.routingLevel === "turn" && inTok >= frontierSpec.minCacheableTokens) {
      prevTurnWarmEligible = true;
    }
    return acc + (inTok / 1_000_000) * inRate + (outTok / 1_000_000) * frontierSpec.outputPerMTok;
  }, 0);
}
