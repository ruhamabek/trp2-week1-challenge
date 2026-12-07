import type { DecisionEngine, EngineAdvice, SessionFeatures } from "../types.js";

export class FeatureScorerEngine implements DecisionEngine {
  readonly name = "feature-logistic-v1";

  async advise(f: SessionFeatures): Promise<EngineAdvice> {
    let z = -0.6;
    z += f.turnIndex === 1 ? 1.1 : 0.0;
    z += f.consecutiveFailures * 0.95;
    z += Math.max(0, f.maxSameFileEdits - 1) * 0.7;
    z += f.estimatedPrefixTokens > 25_000 ? 0.65 : 0.0;
    z += f.routingLevel === "subtask" ? -1.4 : 0.0;

    const probFrontier = 1 / (1 + Math.exp(-z));
    const suggestedTier = probFrontier >= 0.5 ? "frontier" : "economy";
    const suggestedEffort = probFrontier >= 0.8 ? "high" : probFrontier >= 0.5 ? "medium" : "low";

    return {
      engineName: this.name,
      suggestedTier,
      suggestedEffort,
      confidence: Number((Math.abs(probFrontier - 0.5) * 2).toFixed(2)),
      rationale: `Logistic difficulty p(gemini-2.5-flash)=${probFrontier.toFixed(2)} at prefix=${f.estimatedPrefixTokens} tok.`,
    };
  }
}