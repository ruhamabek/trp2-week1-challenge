import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { estimateSwitchCost } from "./cost-estimator.js";
import { HeuristicEngine } from "./engines/heuristic-engine.js";
import { FeatureScorerEngine } from "./engines/feature-scorer-engine.js";
import type {
  DecisionEngine,
  DecisionTraceRecord,
  ModelSpec,
  PolicyConfig,
  ReasoningEffort,
  SessionFeatures,
} from "./types.js";

export default function routedHarnessPlugin(pi: ExtensionAPI) {
  const repoRoot = process.cwd();
  const policyPath = path.join(repoRoot, "policy.json");
  const policy: PolicyConfig = JSON.parse(fs.readFileSync(policyPath, "utf-8"));

  const engine: DecisionEngine =
    process.env.ROUTER_ENGINE === "scorer" ? new FeatureScorerEngine() : new HeuristicEngine();

  const sessionId = `sess-${Date.now()}`;
  const traceFile = path.join(repoRoot, "traces", `${sessionId}.jsonl`);
  fs.mkdirSync(path.dirname(traceFile), { recursive: true });

  let routingEnabled = true;
  let turnIndex = 0;
  let lastCallTimestamp = 0;
  let compactedSinceLastCall = false;
  let consecutiveFailures = 0;
  let providerRetryCount = 0;
  let recentVerificationPassed = false;
  let sensitivePathTouched = false;
  let cumulativeCostUsd = 0;
  let rollingAvgOutputTokens: number | undefined = undefined;
  let awaitingProviderResponse = false;
  let evaluatedCurrentTurn = false;
  let receiptPrinted = false;

  const fileEditCounts = new Map<string, number>();
  const decisions: DecisionTraceRecord[] = [];
  let activeSpec: ModelSpec =
    policy.allowedModels.find(
      (m) => m.provider === policy.defaultPinnedModel.provider && m.id === policy.defaultPinnedModel.id
    ) ?? policy.allowedModels[0];

  function resolveModelSpec(tier: "economy" | "frontier"): ModelSpec {
    return policy.allowedModels.find((m) => m.tier === tier) ?? activeSpec;
  }

  function checkSensitivePath(text: string) {
    for (const rule of policy.sensitivePathFloors) {
      if (new RegExp(rule.pattern, "m").test(text)) {
        sensitivePathTouched = true;
      }
    }
  }

  async function evaluateAndRoute(ctx: any, routingLevel: "turn" | "subtask", promptText: string) {
    turnIndex += 1;
    checkSensitivePath(promptText);

    const now = Date.now();
    const secondsSinceLastCall = lastCallTimestamp === 0 ? 9999 : (now - lastCallTimestamp) / 1000;
    const latestActualInput = decisions[decisions.length - 1]?.reportedUsage?.inputTokens;
    const estimatedPrefixTokens = latestActualInput
      ? latestActualInput + 400
      : Math.max(800, turnIndex * 2400);
    const maxSameFileEdits = Math.max(0, ...fileEditCounts.values());

    const features: SessionFeatures = {
      turnIndex,
      routingLevel,
      estimatedPrefixTokens,
      secondsSinceLastCall,
      compactedSinceLastCall,
      consecutiveFailures,
      maxSameFileEdits,
      providerRetryCount,
      recentVerificationPassed,
      sensitivePathTouched,
      cumulativeCostUsd,
      latestUserOrToolText: promptText.slice(0, 300),
    };

    const advice = await engine.advise(features);
    let targetTier = advice.suggestedTier;
    let targetEffort: ReasoningEffort = advice.suggestedEffort;
    let policyRuleFired = "ENGINE_ADVICE_ACCEPTED";

    if (!routingEnabled) {
      targetTier = "frontier";
      targetEffort = "medium";
      policyRuleFired = "ROUTING_DISABLED_PINNED";
    } else {
      if (sensitivePathTouched) {
        targetTier = "frontier";
        policyRuleFired = "SENSITIVE_PATH_FLOOR";
      } else if (consecutiveFailures >= 2) {
        targetTier = "frontier";
        targetEffort = "high";
        policyRuleFired = "STEP_UP_FAILURES";
      } else if (maxSameFileEdits >= 3) {
        targetTier = "frontier";
        targetEffort = "high";
        policyRuleFired = "STEP_UP_EDIT_CHURN";
      } else if (cumulativeCostUsd >= policy.costCeilingUsdPerTask) {
        targetTier = "economy";
        targetEffort = "low";
        policyRuleFired = "COST_CEILING_CAP";
      }
    }

    const candidateSpec = resolveModelSpec(targetTier);
    const costEstimate = estimateSwitchCost({
      currentModel: activeSpec,
      candidateModel: candidateSpec,
      prefixTokens: estimatedPrefixTokens,
      secondsSinceLastCall,
      compactedSinceLastCall,
      targetEffort,
      rollingAvgOutputTokens,
    });

    let finalSpec = candidateSpec;
    if (
      routingEnabled &&
      candidateSpec.id !== activeSpec.id &&
      !costEstimate.worthSwitching &&
      policyRuleFired === "ENGINE_ADVICE_ACCEPTED"
    ) {
      finalSpec = activeSpec;
      policyRuleFired = "NO_SWITCH_WARM_PENALTY";
    }

    const switched = finalSpec.id !== activeSpec.id;
    if (switched) {
      const registryModel = ctx.modelRegistry
        ?.getAll?.()
        .find((m: any) => m.provider === finalSpec.provider && m.id === finalSpec.id);
      if (registryModel) {
        await pi.setModel(registryModel);
      }
      if (typeof (pi as any).setThinkingLevel === "function") {
        (pi as any).setThinkingLevel(targetEffort);
      }
      activeSpec = finalSpec;
    }

    lastCallTimestamp = now;
    compactedSinceLastCall = false;
    cumulativeCostUsd += switched ? costEstimate.switchCostUsd : costEstimate.stayCostUsd;

    const record: DecisionTraceRecord = {
      timestamp: new Date(now).toISOString(),
      sessionId,
      turnIndex,
      routingLevel,
      engineInputs: features,
      engineOutput: advice,
      policyRuleFired,
      chosenModel: `${finalSpec.provider}/${finalSpec.id}`,
      chosenEffort: targetEffort,
      switched,
      costEstimate,
      taskOutcome: "in_progress",
    };

    decisions.push(record);
    fs.appendFileSync(traceFile, JSON.stringify(record) + "\n");
  }

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    awaitingProviderResponse = false;
    evaluatedCurrentTurn = true;
    await evaluateAndRoute(ctx, "turn", String(event?.prompt ?? ""));
  });

  pi.on("before_provider_request", async (_event: any, ctx: any) => {
    // 1. Retry failover: if awaitingProviderResponse is still true, Pi is retrying a 429/503 error
    if (awaitingProviderResponse && routingEnabled) {
      const altSpec =
        policy.allowedModels.find((m) => m.provider !== activeSpec.provider) ?? activeSpec;
      const registryModel = ctx.modelRegistry
        ?.getAll?.()
        .find((m: any) => m.provider === altSpec.provider && m.id === altSpec.id);
      if (registryModel && altSpec.id !== activeSpec.id) {
        await pi.setModel(registryModel);
        activeSpec = altSpec;
        providerRetryCount += 1;
        fs.appendFileSync(
          traceFile,
          JSON.stringify({
            timestamp: new Date().toISOString(),
            type: "provider_failover",
            turnIndex,
            policyRuleFired: "STEP_UP_PROVIDER_RETRY",
            chosenModel: `${altSpec.provider}/${altSpec.id}`,
            reason: "Upstream retry detected (429/503)",
          }) + "\n"
        );
      }
    } else if (!evaluatedCurrentTurn) {
      // 2. Subsequent LLM call in a multi-tool agent loop (after previous turn_end succeeded)
      await evaluateAndRoute(ctx, "turn", "");
    }
    evaluatedCurrentTurn = false;
    awaitingProviderResponse = true;
  });

  pi.on("turn_end", async (event: any) => {
    const usage = event?.message?.usage ?? event?.usage;
    const latest = decisions[decisions.length - 1];
    if (!usage || !latest) return;

    const inputTokens = Number(usage.input ?? usage.inputTokens ?? 0);
    const cachedInputTokens = Number(usage.cacheRead ?? usage.cachedInputTokens ?? 0);
    const outputTokens = Number(usage.output ?? usage.outputTokens ?? 0);

    // Ignore 0-token failed retry turns so awaitingProviderResponse stays true for failover
    if (inputTokens === 0 && outputTokens === 0) return;

    awaitingProviderResponse = false;
    const uncachedInput = Math.max(0, inputTokens - cachedInputTokens);

    const actualCostUsd = Number(
      (
        (uncachedInput / 1_000_000) * activeSpec.inputPerMTok +
        (cachedInputTokens / 1_000_000) * activeSpec.cachedReadPerMTok +
        (outputTokens / 1_000_000) * activeSpec.outputPerMTok
      ).toFixed(6)
    );

    latest.reportedUsage = {
      inputTokens,
      cachedInputTokens,
      outputTokens,
      actualCostUsd,
    };

    const priorEstimate = latest.switched
      ? latest.costEstimate.switchCostUsd
      : latest.costEstimate.stayCostUsd;
    cumulativeCostUsd = Math.max(0, cumulativeCostUsd - priorEstimate + actualCostUsd);

    if (outputTokens > 0) {
      rollingAvgOutputTokens =
        rollingAvgOutputTokens === undefined
          ? outputTokens
          : 0.7 * rollingAvgOutputTokens + 0.3 * outputTokens;
    }

    fs.appendFileSync(
      traceFile,
      JSON.stringify({
        type: "usage_update",
        turnIndex: latest.turnIndex,
        model: `${activeSpec.provider}/${activeSpec.id}`,
        reportedUsage: latest.reportedUsage,
        rollingAvgOutputTokens: rollingAvgOutputTokens ? Math.round(rollingAvgOutputTokens) : undefined,
      }) + "\n"
    );
  });

  pi.on("tool_execution_end", async (event: any) => {
    const toolName = String(event?.toolName ?? "");
    const isError = Boolean(event?.isError);
    const argsText = JSON.stringify(event?.args ?? {});
    checkSensitivePath(argsText);

    if (toolName === "bash") {
      if (isError) {
        consecutiveFailures += 1;
        recentVerificationPassed = false;
      } else {
        consecutiveFailures = 0;
        recentVerificationPassed = true;
      }
    }
    if ((toolName === "edit" || toolName === "write") && event?.args?.path) {
      const p = String(event.args.path);
      fileEditCounts.set(p, (fileEditCounts.get(p) ?? 0) + 1);
    }
  });

  pi.on("session_compact", async () => {
    compactedSinceLastCall = true;
  });

  pi.registerCommand("route", {
    description: "Explain recent routing decisions in plain words",
    handler: async (_args: string, ctx: any) => {
      const recent = decisions.slice(-5);
      const summary = recent
        .map(
          (d) =>
            `Turn ${d.turnIndex} [${d.routingLevel}]: ${d.chosenModel} (effort=${d.chosenEffort}) | rule=${d.policyRuleFired} | est=$${d.costEstimate.stayCostUsd}/$${d.costEstimate.switchCostUsd}` +
            (d.reportedUsage ? ` | actual=$${d.reportedUsage.actualCostUsd}` : "")
        )
        .join("\n");
      ctx.ui?.notify?.(summary || "No routing decisions recorded yet.", "info");
    },
  });

  pi.registerCommand("route-off", {
    description: "Disable dynamic routing and pin Pi to google/gemini-2.5-flash",
    handler: async (_args: string, ctx: any) => {
      routingEnabled = false;
      const pinned = resolveModelSpec("frontier");
      const registryModel = ctx.modelRegistry
        ?.getAll?.()
        .find((m: any) => m.provider === pinned.provider && m.id === pinned.id);
      if (registryModel) {
        await pi.setModel(registryModel);
      }
      activeSpec = pinned;
      ctx.ui?.notify?.(`Routing OFF. Pinned to ${pinned.provider}/${pinned.id}.`, "warning");
    },
  });

  pi.on("agent_end", async () => {
    if (receiptPrinted) return;
    receiptPrinted = true;

    const frontierSpec = resolveModelSpec("frontier");
    const estPinnedCost = decisions.reduce((acc, d) => {
      const inTok = d.reportedUsage?.inputTokens ?? d.costEstimate.prefixTokens;
      const outTok = d.reportedUsage?.outputTokens ?? 600;
      const inRate =
        inTok >= frontierSpec.minCacheableTokens
          ? frontierSpec.cachedReadPerMTok
          : frontierSpec.inputPerMTok;
      return acc + (inTok / 1_000_000) * inRate + (outTok / 1_000_000) * frontierSpec.outputPerMTok;
    }, 0);

    const estRoutedCost = decisions.reduce(
      (acc, d) =>
        acc +
        (d.reportedUsage?.actualCostUsd ??
          (d.switched ? d.costEstimate.switchCostUsd : d.costEstimate.stayCostUsd)),
      0
    );

    const cacheHits = decisions.filter((d) => d.costEstimate.cacheWarm && !d.switched).length;
    const hitRate = decisions.length ? ((cacheHits / decisions.length) * 100).toFixed(1) : "0.0";

    console.error(
      `\n=== ROUTING RECEIPT (${sessionId}) ===\n` +
        `Engine: ${engine.name} | Decisions: ${decisions.length} | Cache Hit Rate (est): ${hitRate}%\n` +
        `Modeled Routed Cost: $${estRoutedCost.toFixed(4)} | Modeled Pinned Frontier Cost (estimate): $${estPinnedCost.toFixed(4)} | Actual Free-Tier Spend: $0.0000\n` +
        `Trace file: ${traceFile}\n`
    );
  });
}