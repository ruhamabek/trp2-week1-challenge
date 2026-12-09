import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import {
  calculateTokenCostUsd,
  estimatePinnedFrontierCostUsd,
} from "./cost-estimator.js";
import { FeatureScorerEngine } from "./engines/feature-scorer-engine.js";
import { HeuristicEngine } from "./engines/heuristic-engine.js";
import {
  applyPolicy,
  loadPolicy,
  matchesSensitivePath,
  resolveModelByTier,
  resolveTracesDir,
} from "./policy.js";
import { runIsolatedSubtask } from "./subtask-runner.js";
import type {
  DecisionEngine,
  DecisionTraceRecord,
  ModelSpec,
  PolicyConfig,
  ReasoningEffort,
  SessionFeatures,
  SubtaskRunner,
} from "./types.js";

export interface RouterPluginDeps {
  policy?: PolicyConfig;
  engine?: DecisionEngine;
  tracesDir?: string;
  subtaskRunner?: SubtaskRunner;
}

export interface ModelMixEntry {
  model: string;
  calls: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  modeledCostUsd: number;
}

/**
 * Create the Copperline routed-harness Pi extension with optional test dependencies.
 */
export function createRoutedHarnessPlugin(deps: RouterPluginDeps = {}) {
  return function routedHarnessPlugin(pi: ExtensionAPI) {
    const policy = deps.policy ?? loadPolicy();
    const engine: DecisionEngine =
      deps.engine ??
      (process.env.ROUTER_ENGINE === "scorer"
        ? new FeatureScorerEngine()
        : new HeuristicEngine());
    const subtaskRunner: SubtaskRunner = deps.subtaskRunner ?? runIsolatedSubtask;

    const sessionId = `sess-${Date.now()}-${process.pid}`;
    const harborTaskId = process.env.HARBOR_TASK_ID || undefined;
    const tracesDir = deps.tracesDir ?? resolveTracesDir();
    fs.mkdirSync(tracesDir, { recursive: true });
    const traceFile = path.join(tracesDir, `${sessionId}.jsonl`);
    const eventLogFile = path.join(tracesDir, `${sessionId}.events.jsonl`);

    let routingEnabled = true;
    let turnIndex = 0;
    let lastCallTimestamp = 0;
    let requestStartTimestamp = 0;
    let compactedSinceLastCall = false;
    let consecutiveFailures = 0;
    let providerRetryCount = 0;
    let recentVerificationPassed = false;
    let sensitivePathTouched = false;
    let cumulativeCostUsd = 0;
    let rollingAvgOutputTokens: number | undefined = undefined;
    let awaitingProviderResponse = false;
    let pendingTurnDecision = false;
    let hasUnsignedToolCallInHistory = false;
    let lastStopReason: string | undefined = undefined;
    let receiptPrinted = false;

    const fileEditCounts = new Map<string, number>();
    const decisions: DecisionTraceRecord[] = [];

    let activeSpec: ModelSpec =
      policy.allowedModels.find(
        (m) =>
          m.provider === policy.defaultPinnedModel.provider &&
          m.id === policy.defaultPinnedModel.id
      ) ?? policy.allowedModels[0];
    let activeEffort: ReasoningEffort = "medium";

    function appendEvent(payload: Record<string, unknown>) {
      fs.appendFileSync(
        eventLogFile,
        JSON.stringify({ timestamp: new Date().toISOString(), sessionId, ...payload }) + "\n"
      );
    }

    function syncTraceFile() {
      const content =
        decisions.map((d) => JSON.stringify(d)).join("\n") + (decisions.length ? "\n" : "");
      fs.writeFileSync(traceFile, content);
    }

    appendEvent({
      type: "plugin_loaded",
      engine: engine.name,
      policyVersion: policy.version,
      harborTaskId,
      defaultModel: `${activeSpec.provider}/${activeSpec.id}`,
    });

    async function applyModelAndEffort(ctx: any, nextSpec: ModelSpec, nextEffort: ReasoningEffort) {
      if (nextSpec.id !== activeSpec.id || nextSpec.provider !== activeSpec.provider) {
        const registryModel = ctx.modelRegistry
          ?.getAll?.()
          .find((m: any) => m.provider === nextSpec.provider && m.id === nextSpec.id);
        if (registryModel) {
          await pi.setModel(registryModel);
        }
        activeSpec = nextSpec;
      }
      if (nextEffort !== activeEffort) {
        if (typeof (pi as any).setThinkingLevel === "function") {
          (pi as any).setThinkingLevel(nextEffort);
        }
        activeEffort = nextEffort;
      }
    }

    async function evaluateAndRoute(
      ctx: any,
      routingLevel: "turn" | "subtask",
      promptText: string,
      extraPaths: string[] = []
    ): Promise<{ record: DecisionTraceRecord; chosenSpec: ModelSpec }> {
      turnIndex += 1;
      if (matchesSensitivePath(policy, [promptText, ...extraPaths])) {
        sensitivePathTouched = true;
      }

      const now = Date.now();
      const secondsSinceLastCall =
        lastCallTimestamp === 0 ? 9999 : (now - lastCallTimestamp) / 1000;

      const latestTurnDecision = [...decisions]
        .reverse()
        .find((d) => d.routingLevel === "turn" && d.reportedUsage);
      const estimatedPrefixTokens =
        routingLevel === "subtask"
          ? Math.max(500, Math.ceil(promptText.length / 4))
          : latestTurnDecision?.reportedUsage?.inputTokens
            ? latestTurnDecision.reportedUsage.inputTokens + 400
            : Math.max(800, turnIndex * 2400);

      const maxSameFileEdits = Math.max(0, ...fileEditCounts.values());

      const features: SessionFeatures = {
        turnIndex,
        routingLevel,
        estimatedPrefixTokens,
        secondsSinceLastCall: routingLevel === "subtask" ? 9999 : secondsSinceLastCall,
        compactedSinceLastCall: routingLevel === "subtask" ? true : compactedSinceLastCall,
        consecutiveFailures,
        maxSameFileEdits,
        providerRetryCount,
        recentVerificationPassed,
        sensitivePathTouched,
        cumulativeCostUsd,
        latestUserOrToolText: promptText.slice(0, 300),
      };

      const advice = await engine.advise(features);
      const policyResult = applyPolicy({
        policy,
        routingEnabled,
        activeSpec,
        features,
        advice,
        rollingAvgOutputTokens,
        blockGoogleSwitchback: hasUnsignedToolCallInHistory,
      });

      if (routingLevel === "turn") {
        await applyModelAndEffort(ctx, policyResult.finalSpec, policyResult.targetEffort);
        lastCallTimestamp = now;
        compactedSinceLastCall = false;
      }

      cumulativeCostUsd += policyResult.switched
        ? policyResult.costEstimate.switchCostUsd
        : policyResult.costEstimate.stayCostUsd;

      const record: DecisionTraceRecord = {
        timestamp: new Date(now).toISOString(),
        sessionId,
        pluginLoaded: true,
        ...(harborTaskId ? { harborTaskId } : {}),
        turnIndex,
        routingLevel,
        engineInputs: features,
        engineOutput: advice,
        policyRuleFired: policyResult.policyRuleFired,
        chosenModel: `${policyResult.finalSpec.provider}/${policyResult.finalSpec.id}`,
        chosenEffort: policyResult.targetEffort,
        switched: policyResult.switched,
        costEstimate: policyResult.costEstimate,
        taskOutcome: "in_progress",
      };

      decisions.push(record);
      syncTraceFile();
      appendEvent({ type: "decision", record });

      return { record, chosenSpec: policyResult.finalSpec };
    }

    pi.on("before_agent_start", async (event: any, ctx: any) => {
      awaitingProviderResponse = false;
      pendingTurnDecision = true;
      await evaluateAndRoute(ctx, "turn", String(event?.prompt ?? ""));
    });

    pi.on("before_provider_request", async (_event: any, ctx: any) => {
      if (awaitingProviderResponse && routingEnabled) {
        if (!sensitivePathTouched) {
          const altSpec =
            policy.allowedModels.find(
              (m) =>
                m.provider !== activeSpec.provider &&
                !(hasUnsignedToolCallInHistory && m.provider === "google")
            ) ?? activeSpec;
          if (altSpec.id !== activeSpec.id) {
            const prevSpec = activeSpec;
            const now = Date.now();
            const secondsSinceLastCall =
              lastCallTimestamp === 0 ? 9999 : (now - lastCallTimestamp) / 1000;
            const lastDecision = decisions[decisions.length - 1];
            const prefixTokens = lastDecision?.costEstimate.prefixTokens ?? 2400;

            await applyModelAndEffort(ctx, altSpec, activeEffort);
            providerRetryCount += 1;
            turnIndex += 1;

            const failoverFeatures: SessionFeatures = {
              turnIndex,
              routingLevel: "turn",
              estimatedPrefixTokens: prefixTokens,
              secondsSinceLastCall,
              compactedSinceLastCall,
              consecutiveFailures,
              maxSameFileEdits: Math.max(0, ...fileEditCounts.values()),
              providerRetryCount,
              recentVerificationPassed,
              sensitivePathTouched,
              cumulativeCostUsd,
              latestUserOrToolText: "provider_retry_failover",
            };
            const failoverAdvice = await engine.advise(failoverFeatures);
            const failoverRecord: DecisionTraceRecord = {
              timestamp: new Date(now).toISOString(),
              sessionId,
              pluginLoaded: true,
              ...(harborTaskId ? { harborTaskId } : {}),
              turnIndex,
              routingLevel: "turn",
              engineInputs: failoverFeatures,
              engineOutput: failoverAdvice,
              policyRuleFired: "STEP_UP_PROVIDER_RETRY",
              chosenModel: `${altSpec.provider}/${altSpec.id}`,
              chosenEffort: activeEffort,
              switched: true,
              costEstimate: {
                prefixTokens,
                cacheWarm: false,
                stayCostUsd: lastDecision?.costEstimate.stayCostUsd ?? 0,
                switchCostUsd: Number(
                  ((prefixTokens / 1_000_000) * altSpec.cacheWritePerMTok).toFixed(6)
                ),
                worthSwitching: true,
              },
              taskOutcome: "in_progress",
            };
            decisions.push(failoverRecord);
            syncTraceFile();
            appendEvent({
              type: "provider_failover",
              from: `${prevSpec.provider}/${prevSpec.id}`,
              to: `${altSpec.provider}/${altSpec.id}`,
              turnIndex,
            });
          } else if (hasUnsignedToolCallInHistory && activeSpec.provider !== "google") {
            appendEvent({
              type: "failover_blocked",
              policyRuleFired: "NO_SWITCH_THOUGHT_SIG_GUARD",
              turnIndex,
            });
          }
        } else {
          appendEvent({
            type: "failover_blocked",
            policyRuleFired: "NO_SWITCH_FLOOR_LOCK",
            turnIndex,
          });
        }
      } else if (!pendingTurnDecision) {
        await evaluateAndRoute(ctx, "turn", "");
      }
      pendingTurnDecision = false;
      awaitingProviderResponse = true;
      requestStartTimestamp = Date.now();
    });

    pi.on("turn_end", async (event: any, ctx: any) => {
      const msg = event?.message;
      const stopReason = typeof msg?.stopReason === "string" ? msg.stopReason : undefined;

      if (
        msg?.role === "assistant" &&
        msg?.provider &&
        msg.provider !== "google" &&
        Array.isArray(msg?.content) &&
        msg.content.some((block: any) => block?.type === "toolCall" && !block?.thoughtSignature)
      ) {
        hasUnsignedToolCallInHistory = true;
      }

      if (stopReason) {
        lastStopReason = stopReason;
      }

      if (stopReason === "error" || stopReason === "aborted") {
        appendEvent({
          type: "provider_error",
          stopReason,
          errorMessage:
            typeof msg?.errorMessage === "string" ? msg.errorMessage.slice(0, 500) : undefined,
          model: `${activeSpec.provider}/${activeSpec.id}`,
          turnIndex,
        });
        return;
      }

      const usage = msg?.usage ?? event?.usage;
      const latest = [...decisions].reverse().find((d) => d.routingLevel === "turn");
      if (!usage || !latest) return;

      const inputTokens = Number(usage.input ?? usage.inputTokens ?? 0);
      const cachedInputTokens = Number(usage.cacheRead ?? usage.cachedInputTokens ?? 0);
      const outputTokens = Number(usage.output ?? usage.outputTokens ?? 0);

      // Ignore 0-token failed retry turns so awaitingProviderResponse stays true for failover.
      if (inputTokens === 0 && outputTokens === 0) return;

      awaitingProviderResponse = false;
      const latencyMs = requestStartTimestamp > 0 ? Date.now() - requestStartTimestamp : undefined;
      const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens);
      const actualCostUsd = calculateTokenCostUsd(
        activeSpec,
        inputTokens,
        cachedInputTokens,
        outputTokens
      );

      latest.reportedUsage = {
        inputTokens,
        cachedInputTokens,
        uncachedInputTokens,
        outputTokens,
        actualCostUsd,
      };
      if (latencyMs !== undefined) {
        latest.latencyMs = latencyMs;
      }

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

      syncTraceFile();
      appendEvent({
        type: "usage_update",
        turnIndex: latest.turnIndex,
        model: `${activeSpec.provider}/${activeSpec.id}`,
        reportedUsage: latest.reportedUsage,
        latencyMs,
      });

      // Route before the next turn_start so pi.setModel() takes effect without a 1-call lag.
      if (stopReason !== "stop") {
        pendingTurnDecision = true;
        await evaluateAndRoute(ctx, "turn", "");
      }
    });

    pi.on("tool_execution_end", async (event: any) => {
      if (activeSpec.provider !== "google") {
        hasUnsignedToolCallInHistory = true;
      }
      const toolName = String(event?.toolName ?? "");
      const isError = Boolean(event?.isError);
      const rawArgs = event?.args ?? {};
      const candidateTexts = [
        String(rawArgs.path ?? ""),
        String(rawArgs.file_path ?? ""),
        String(rawArgs.command ?? ""),
        JSON.stringify(rawArgs),
      ];
      if (matchesSensitivePath(policy, candidateTexts)) {
        sensitivePathTouched = true;
      }

      if (toolName === "bash") {
        if (isError) {
          consecutiveFailures += 1;
          recentVerificationPassed = false;
        } else {
          consecutiveFailures = 0;
          recentVerificationPassed = true;
        }
      }
      if ((toolName === "edit" || toolName === "write") && (rawArgs.path || rawArgs.file_path)) {
        const p = String(rawArgs.path ?? rawArgs.file_path);
        fileEditCounts.set(p, (fileEditCounts.get(p) ?? 0) + 1);
      }
    });

    pi.on("session_compact", async () => {
      compactedSinceLastCall = true;
      appendEvent({ type: "session_compact", turnIndex });
    });

    pi.registerTool({
      name: "delegate_subtask",
      label: "Delegate Sub-task",
      description:
        "Run a well-scoped sub-task in a fresh isolated Pi context with a written specification instead of sending full parent history.",
      promptSnippet:
        "Delegate isolated exploration, focused edits, or verification sub-tasks to a fresh context with a written spec.",
      promptGuidelines: [
        "Use delegate_subtask for independent searches or self-contained edits where passing full history is unnecessary.",
        "Always include all file paths, symbols, constraints, and acceptance criteria in spec so the child never has to rediscover what you already know.",
      ],
      parameters: Type.Object({
        goal: Type.String({ description: "Concise objective of the sub-task." }),
        spec: Type.String({
          description:
            "Self-contained written specification: context needed, exact files/symbols, and expected output.",
        }),
        files: Type.Optional(
          Type.Array(Type.String(), {
            description: "Relevant file paths (checked against sensitive path policy floors).",
          })
        ),
        readOnly: Type.Optional(
          Type.Boolean({
            description: "If true, restrict child tools to read, grep, find, and ls.",
          })
        ),
      }),
      async execute(_toolCallId, params, signal, _onUpdate, ctx) {
        const { record, chosenSpec } = await evaluateAndRoute(
          ctx,
          "subtask",
          `${params.goal}\n${params.spec}`,
          params.files ?? []
        );

        const result = await subtaskRunner({
          model: chosenSpec,
          effort: record.chosenEffort,
          goal: params.goal,
          spec: params.spec,
          files: params.files,
          readOnly: params.readOnly,
          cwd: ctx?.cwd ?? process.cwd(),
          signal,
        });

        const actualCostUsd = calculateTokenCostUsd(
          chosenSpec,
          result.usage.inputTokens,
          result.usage.cachedInputTokens,
          result.usage.outputTokens
        );
        const uncachedInputTokens = Math.max(
          0,
          result.usage.inputTokens - result.usage.cachedInputTokens
        );

        record.reportedUsage = {
          inputTokens: result.usage.inputTokens,
          cachedInputTokens: result.usage.cachedInputTokens,
          uncachedInputTokens,
          outputTokens: result.usage.outputTokens,
          actualCostUsd,
        };
        record.latencyMs = result.latencyMs;

        const priorEstimate = record.switched
          ? record.costEstimate.switchCostUsd
          : record.costEstimate.stayCostUsd;
        cumulativeCostUsd = Math.max(0, cumulativeCostUsd - priorEstimate + actualCostUsd);

        syncTraceFile();
        appendEvent({
          type: "subtask_completed",
          turnIndex: record.turnIndex,
          model: record.chosenModel,
          exitCode: result.exitCode,
          reportedUsage: record.reportedUsage,
          latencyMs: result.latencyMs,
        });

        return {
          content: [
            {
              type: "text",
              text:
                `[subtask model=${record.chosenModel} effort=${record.chosenEffort} rule=${record.policyRuleFired} ` +
                `tokens=${result.usage.inputTokens}in/${result.usage.outputTokens}out cost=$${actualCostUsd.toFixed(6)}]\n\n` +
                result.output,
            },
          ],
          details: {
            chosenModel: record.chosenModel,
            policyRuleFired: record.policyRuleFired,
            exitCode: result.exitCode,
            reportedUsage: record.reportedUsage,
            latencyMs: result.latencyMs,
          },
        };
      },
    });

    pi.registerCommand("route", {
      description: "Explain recent routing decisions in plain words",
      handler: async (_args: string, ctx: any) => {
        const recent = decisions.slice(-5);
        const summary = recent
          .map(
            (d) =>
              `Turn ${d.turnIndex} [${d.routingLevel}]: ${d.chosenModel} (effort=${d.chosenEffort}) | ` +
              `rule=${d.policyRuleFired} | est(stay=$${d.costEstimate.stayCostUsd.toFixed(5)}, switch=$${d.costEstimate.switchCostUsd.toFixed(5)})` +
              (d.reportedUsage
                ? ` | actual=$${d.reportedUsage.actualCostUsd.toFixed(5)} (cached=${d.reportedUsage.cachedInputTokens}/${d.reportedUsage.inputTokens})`
                : "")
          )
          .join("\n");
        ctx.ui?.notify?.(summary || "No routing decisions recorded yet.", "info");
      },
    });

    pi.registerCommand("route-off", {
      description: "Disable dynamic routing and pin Pi to google/gemini-2.5-flash",
      handler: async (_args: string, ctx: any) => {
        routingEnabled = false;
        const pinned = resolveModelByTier(policy, "frontier", activeSpec);
        await applyModelAndEffort(ctx, pinned, "medium");
        appendEvent({ type: "routing_disabled", pinned: `${pinned.provider}/${pinned.id}` });
        ctx.ui?.notify?.(`Routing OFF. Pinned to ${pinned.provider}/${pinned.id}.`, "warning");
      },
    });

    pi.on("agent_end", async (event: any) => {
      if (receiptPrinted) return;
      receiptPrinted = true;

      const lastAssistant = Array.isArray(event?.messages)
        ? [...event.messages].reverse().find((m: any) => m?.role === "assistant")
        : undefined;
      const endedWithError =
        lastStopReason === "error" ||
        lastStopReason === "aborted" ||
        lastAssistant?.stopReason === "error" ||
        lastAssistant?.stopReason === "aborted";

      const finalOutcome: "passed" | "failed" =
        endedWithError || consecutiveFailures > 0 ? "failed" : "passed";
      for (const d of decisions) {
        d.taskOutcome = finalOutcome;
      }
      syncTraceFile();

      const frontierSpec = resolveModelByTier(policy, "frontier", activeSpec);
      const estPinnedCost = estimatePinnedFrontierCostUsd(frontierSpec, decisions);
      const estRoutedCost = decisions.reduce(
        (acc, d) =>
          acc +
          (d.reportedUsage?.actualCostUsd ??
            (d.switched ? d.costEstimate.switchCostUsd : d.costEstimate.stayCostUsd)),
        0
      );

      let totalInput = 0;
      let totalCached = 0;
      const mixMap = new Map<string, ModelMixEntry>();
      for (const d of decisions) {
        const entry = mixMap.get(d.chosenModel) ?? {
          model: d.chosenModel,
          calls: 0,
          inputTokens: 0,
          cachedInputTokens: 0,
          outputTokens: 0,
          modeledCostUsd: 0,
        };
        entry.calls += 1;
        if (d.reportedUsage) {
          entry.inputTokens += d.reportedUsage.inputTokens;
          entry.cachedInputTokens += d.reportedUsage.cachedInputTokens;
          entry.outputTokens += d.reportedUsage.outputTokens;
          entry.modeledCostUsd += d.reportedUsage.actualCostUsd;
          totalInput += d.reportedUsage.inputTokens;
          totalCached += d.reportedUsage.cachedInputTokens;
        } else {
          entry.modeledCostUsd += d.switched
            ? d.costEstimate.switchCostUsd
            : d.costEstimate.stayCostUsd;
        }
        mixMap.set(d.chosenModel, entry);
      }

      const hitRate =
        totalInput > 0
          ? ((totalCached / totalInput) * 100).toFixed(1)
          : decisions.length
            ? (
                (decisions.filter((d) => d.costEstimate.cacheWarm && !d.switched).length /
                  decisions.length) *
                100
              ).toFixed(1)
            : "0.0";

      const mixSummary = [...mixMap.values()]
        .map(
          (m) =>
            `  - ${m.model}: ${m.calls} calls (${m.inputTokens} in / ${m.cachedInputTokens} cached / ${m.outputTokens} out, modeled $${m.modeledCostUsd.toFixed(4)})`
        )
        .join("\n");

      appendEvent({
        type: "session_summary",
        taskOutcome: finalOutcome,
        totalDecisions: decisions.length,
        cacheHitRatePct: Number(hitRate),
        modeledRoutedCostUsd: Number(estRoutedCost.toFixed(6)),
        modeledPinnedFrontierEstimateUsd: Number(estPinnedCost.toFixed(6)),
        modelMix: [...mixMap.values()],
      });

      console.error(
        `\n=== ROUTING RECEIPT (${sessionId}) ===\n` +
          `Engine: ${engine.name} | Decisions: ${decisions.length} | Cache Hit Rate: ${hitRate}%\n` +
          `Model Mix:\n${mixSummary || "  (none)"}\n` +
          `Modeled Routed Cost: $${estRoutedCost.toFixed(4)} | Modeled Pinned Frontier Cost (estimate): $${estPinnedCost.toFixed(4)} | Actual Free-Tier Spend: $0.0000\n` +
          `Trace file: ${traceFile}\n`
      );
    });
  };
}

export default createRoutedHarnessPlugin();
