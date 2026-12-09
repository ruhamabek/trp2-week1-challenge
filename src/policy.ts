import * as fs from "node:fs";
import * as path from "node:path";
import { estimateSwitchCost, isCacheWarm } from "./cost-estimator.js";
import type {
  EngineAdvice,
  ModelSpec,
  ModelTier,
  PolicyConfig,
  ReasoningEffort,
  SessionFeatures,
  SwitchCostEstimate,
} from "./types.js";

/**
 * Resolve the package root directory reliably whether loaded from `src/` or compiled `dist/`.
 */
export function getPluginRootDir(): string {
  const parent = path.resolve(__dirname, "..");
  if (fs.existsSync(path.join(parent, "policy.json"))) {
    return parent;
  }
  return process.cwd();
}

/**
 * Load policy configuration from ROUTER_POLICY_PATH, package root, or current working directory.
 */
export function loadPolicy(policyPathOverride?: string): PolicyConfig {
  const candidates = [
    policyPathOverride,
    process.env.ROUTER_POLICY_PATH,
    path.join(getPluginRootDir(), "policy.json"),
    path.join(process.cwd(), "policy.json"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return JSON.parse(fs.readFileSync(candidate, "utf-8")) as PolicyConfig;
    }
  }
  throw new Error(`Could not locate policy.json (checked: ${candidates.join(", ")})`);
}

/**
 * Resolve the trace output directory without dirtying the target repository under test.
 */
export function resolveTracesDir(): string {
  return process.env.ROUTER_TRACES_DIR || path.join(getPluginRootDir(), "traces");
}

/**
 * Resolve a model spec from the policy pool by tier.
 */
export function resolveModelByTier(
  policy: PolicyConfig,
  tier: ModelTier,
  fallback: ModelSpec
): ModelSpec {
  return policy.allowedModels.find((m) => m.tier === tier) ?? fallback;
}

/**
 * Check whether text or structured tool arguments reference a sensitive path defined in policy.
 */
export function matchesSensitivePath(policy: PolicyConfig, rawTexts: string[]): boolean {
  const combined = rawTexts.filter(Boolean).join("\n");
  if (!combined) return false;

  for (const rule of policy.sensitivePathFloors) {
    const regex = new RegExp(rule.pattern, "m");
    if (regex.test(combined)) {
      return true;
    }
  }
  return false;
}

export interface PolicyEvaluationResult {
  finalSpec: ModelSpec;
  targetEffort: ReasoningEffort;
  policyRuleFired: string;
  costEstimate: SwitchCostEstimate;
  switched: boolean;
}

/**
 * Enforce policy floors, step-up/step-down rules, and warm-cache guards over engine advice.
 */
export function applyPolicy(params: {
  policy: PolicyConfig;
  routingEnabled: boolean;
  activeSpec: ModelSpec;
  features: SessionFeatures;
  advice: EngineAdvice;
  rollingAvgOutputTokens?: number;
  blockGoogleSwitchback?: boolean;
}): PolicyEvaluationResult {
  const {
    policy,
    routingEnabled,
    activeSpec,
    features,
    advice,
    rollingAvgOutputTokens,
    blockGoogleSwitchback = false,
  } = params;

  const frontierSpec = resolveModelByTier(policy, "frontier", activeSpec);
  const economySpec = resolveModelByTier(policy, "economy", activeSpec);

  const warmCache = isCacheWarm({
    model: activeSpec,
    prefixTokens: features.estimatedPrefixTokens,
    secondsSinceLastCall: features.secondsSinceLastCall,
    compactedSinceLastCall: features.compactedSinceLastCall,
  });

  let targetTier: ModelTier = advice.suggestedTier;
  let targetEffort: ReasoningEffort = advice.suggestedEffort;
  let policyRuleFired = "ENGINE_ADVICE_ACCEPTED";

  if (!routingEnabled) {
    targetTier = "frontier";
    targetEffort = "medium";
    policyRuleFired = "ROUTING_DISABLED_PINNED";
  } else if (features.sensitivePathTouched) {
    targetTier = "frontier";
    if (features.consecutiveFailures >= 2 || features.maxSameFileEdits >= 3) {
      targetEffort = "high";
    }
    policyRuleFired =
      activeSpec.tier === "frontier" && advice.suggestedTier !== "frontier"
        ? "NO_SWITCH_FLOOR_LOCK"
        : "SENSITIVE_PATH_FLOOR";
  } else if (features.consecutiveFailures >= 2) {
    targetTier = "frontier";
    targetEffort = "high";
    policyRuleFired = "STEP_UP_FAILURES";
  } else if (features.maxSameFileEdits >= 3) {
    targetTier = "frontier";
    targetEffort = "high";
    policyRuleFired = "STEP_UP_EDIT_CHURN";
  } else if (features.cumulativeCostUsd >= policy.costCeilingUsdPerTask) {
    targetTier = "economy";
    targetEffort = "low";
    policyRuleFired = "COST_CEILING_CAP";
  } else if (
    features.recentVerificationPassed &&
    !warmCache &&
    activeSpec.tier === "frontier"
  ) {
    targetTier = "economy";
    targetEffort = "low";
    policyRuleFired = "STEP_DOWN_VERIFIED_COLD";
  }

  const candidateSpec = targetTier === "frontier" ? frontierSpec : economySpec;

  // For fresh-context sub-tasks, the child starts cold with only the written spec prefix,
  // so stayCostUsd and switchCostUsd reflect starting a cold child on activeSpec vs candidateSpec.
  const isSubtask = features.routingLevel === "subtask";
  const costEstimate = estimateSwitchCost({
    currentModel: activeSpec,
    candidateModel: candidateSpec,
    prefixTokens: features.estimatedPrefixTokens,
    secondsSinceLastCall: isSubtask ? 9999 : features.secondsSinceLastCall,
    compactedSinceLastCall: isSubtask ? true : features.compactedSinceLastCall,
    targetEffort,
    rollingAvgOutputTokens: isSubtask ? undefined : rollingAvgOutputTokens,
  });

  let finalSpec = candidateSpec;
  if (
    routingEnabled &&
    !isSubtask &&
    candidateSpec.id !== activeSpec.id &&
    costEstimate.cacheWarm &&
    !costEstimate.worthSwitching &&
    policyRuleFired === "ENGINE_ADVICE_ACCEPTED"
  ) {
    finalSpec = activeSpec;
    policyRuleFired = "NO_SWITCH_WARM_PENALTY";
  }

  // Prevent HTTP 400 thought_signature errors when returning to Gemini after an unsigned non-Google toolCall.
  if (
    routingEnabled &&
    !isSubtask &&
    blockGoogleSwitchback &&
    activeSpec.provider !== "google" &&
    finalSpec.provider === "google"
  ) {
    finalSpec = activeSpec;
    policyRuleFired = "NO_SWITCH_THOUGHT_SIG_GUARD";
  }

  return {
    finalSpec,
    targetEffort,
    policyRuleFired,
    costEstimate,
    switched: isSubtask ? false : finalSpec.id !== activeSpec.id,
  };
}
