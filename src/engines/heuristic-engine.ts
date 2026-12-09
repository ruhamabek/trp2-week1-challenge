import type { DecisionEngine, EngineAdvice, SessionFeatures } from "../types.js";

export class HeuristicEngine implements DecisionEngine {
  readonly name = "heuristic-rules-v1";

  async advise(f: SessionFeatures): Promise<EngineAdvice> {
    if (f.routingLevel === "subtask") {
      return {
        engineName: this.name,
        suggestedTier: "economy",
        suggestedEffort: "low",
        confidence: 0.88,
        rationale: "Isolated sub-task with fresh spec context; Nemotron 3.5 Lightning suffices.",
      };
    }

    if (f.consecutiveFailures >= 2 || f.maxSameFileEdits >= 3) {
      return {
        engineName: this.name,
        suggestedTier: "frontier",
        suggestedEffort: "high",
        confidence: 0.92,
        rationale: `Detected struggle signal (failures=${f.consecutiveFailures}, maxEdits=${f.maxSameFileEdits}); escalating to Gemini 2.5 Flash.`,
      };
    }

    if (f.turnIndex === 1) {
      return {
        engineName: this.name,
        suggestedTier: "frontier",
        suggestedEffort: "medium",
        confidence: 0.80,
        rationale: "Turn 1 planning benefits from Gemini 2.5 Flash reasoning.",
      };
    }

    return {
      engineName: this.name,
      suggestedTier: "economy",
      suggestedEffort: "low",
      confidence: 0.72,
      rationale: "Routine follow-up step with no active failure signals; suggesting Nemotron 3.5 Lightning.",
    };
  }
}