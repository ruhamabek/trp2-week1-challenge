export type ModelTier = "economy" | "frontier";
export type ReasoningEffort = "low" | "medium" | "high";

export interface ModelSpec {
  provider: string;
  id: string;
  tier: ModelTier;
  inputPerMTok: number;
  cachedReadPerMTok: number;
  cacheWritePerMTok: number;
  outputPerMTok: number;
  minCacheableTokens: number;
  cacheTtlSeconds: number;
}

export interface PolicyConfig {
  version: string;
  defaultPinnedModel: { provider: string; id: string };
  allowedModels: ModelSpec[];
  costCeilingUsdPerTask: number;
  latencyTargetMs: number;
  sensitivePathFloors: Array<{ pattern: string; minTier: ModelTier }>;
  stepUpRules: Array<{ id: string; signal: string; action: string }>;
  stepDownRules: Array<{ id: string; signal: string; action: string }>;
  noSwitchRules: Array<{ id: string; condition: string; reason: string }>;
}

export interface SessionFeatures {
  turnIndex: number;
  routingLevel: "turn" | "subtask";
  estimatedPrefixTokens: number;
  secondsSinceLastCall: number;
  compactedSinceLastCall: boolean;
  consecutiveFailures: number;
  maxSameFileEdits: number;
  providerRetryCount: number;
  recentVerificationPassed: boolean;
  sensitivePathTouched: boolean;
  cumulativeCostUsd: number;
  latestUserOrToolText: string;
}

export interface EngineAdvice {
  engineName: string;
  suggestedTier: ModelTier;
  suggestedEffort: ReasoningEffort;
  confidence: number;
  rationale: string;
}

export interface DecisionEngine {
  readonly name: string;
  advise(features: SessionFeatures): Promise<EngineAdvice>;
}

export interface SwitchCostEstimate {
  prefixTokens: number;
  cacheWarm: boolean;
  stayCostUsd: number;
  switchCostUsd: number;
  worthSwitching: boolean;
}

export interface ReportedUsage {
  inputTokens: number;
  cachedInputTokens: number;
  uncachedInputTokens: number;
  outputTokens: number;
  actualCostUsd: number;
}

export interface DecisionTraceRecord {
  timestamp: string;
  sessionId: string;
  pluginLoaded: boolean;
  harborTaskId?: string;
  turnIndex: number;
  routingLevel: "turn" | "subtask";
  engineInputs: SessionFeatures;
  engineOutput: EngineAdvice;
  policyRuleFired: string;
  chosenModel: string;
  chosenEffort: ReasoningEffort;
  switched: boolean;
  costEstimate: SwitchCostEstimate;
  reportedUsage?: ReportedUsage;
  latencyMs?: number;
  taskOutcome: "passed" | "failed" | "in_progress";
}

export interface SubtaskRunParams {
  model: ModelSpec;
  effort: ReasoningEffort;
  goal: string;
  spec: string;
  files?: string[];
  readOnly?: boolean;
  cwd: string;
  signal?: AbortSignal;
}

export interface SubtaskRunResult {
  output: string;
  exitCode: number;
  latencyMs: number;
  usage: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
  };
}

export type SubtaskRunner = (params: SubtaskRunParams) => Promise<SubtaskRunResult>;
