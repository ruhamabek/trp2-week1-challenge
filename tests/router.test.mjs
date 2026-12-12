import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  calculateTokenCostUsd,
  estimateSwitchCost,
  isCacheWarm,
} from "../dist/cost-estimator.js";
import { FeatureScorerEngine } from "../dist/engines/feature-scorer-engine.js";
import { HeuristicEngine } from "../dist/engines/heuristic-engine.js";
import { applyPolicy, loadPolicy, matchesSensitivePath } from "../dist/policy.js";
import { createRoutedHarnessPlugin } from "../dist/router-plugin.js";

const policy = loadPolicy(path.resolve("policy.json"));
const frontierSpec = policy.allowedModels.find((m) => m.tier === "frontier");
const economySpec = policy.allowedModels.find((m) => m.tier === "economy");

function createMockPi() {
  const handlers = new Map();
  const commands = new Map();
  const tools = new Map();
  const setModelCalls = [];
  const setThinkingCalls = [];

  const pi = {
    on(event, fn) {
      if (!handlers.has(event)) handlers.set(event, []);
      handlers.get(event).push(fn);
    },
    registerCommand(name, def) {
      commands.set(name, def);
    },
    registerTool(def) {
      tools.set(def.name, def);
    },
    async setModel(model) {
      setModelCalls.push(`${model.provider}/${model.id}`);
      return true;
    },
    setThinkingLevel(level) {
      setThinkingCalls.push(level);
    },
  };

  const ctx = {
    cwd: process.cwd(),
    modelRegistry: {
      getAll() {
        return [
          { provider: frontierSpec.provider, id: frontierSpec.id },
          { provider: economySpec.provider, id: economySpec.id },
        ];
      },
    },
    notifications: [],
    ui: {
      notify(msg, level) {
        ctx.notifications.push({ msg, level });
      },
    },
  };

  async function emit(event, payload = {}) {
    for (const fn of handlers.get(event) ?? []) {
      await fn(payload, ctx);
    }
  }

  return { pi, ctx, commands, tools, setModelCalls, setThinkingCalls, emit };
}

test("switch cost estimator prices warm cache vs compaction reset accurately", () => {
  // At 250k warm prefix on Gemini 2.5 Flash ($0.03/MTok read), switching to $0.05/MTok write
  // exceeds the 1.5x stay-cost guard despite lower output pricing.
  const warm = estimateSwitchCost({
    currentModel: frontierSpec,
    candidateModel: economySpec,
    prefixTokens: 250_000,
    secondsSinceLastCall: 10,
    compactedSinceLastCall: false,
    targetEffort: "low",
  });
  assert.equal(warm.cacheWarm, true);
  assert.equal(warm.worthSwitching, false);
  assert.ok(warm.switchCostUsd > warm.stayCostUsd * 1.5);

  const compacted = estimateSwitchCost({
    currentModel: frontierSpec,
    candidateModel: economySpec,
    prefixTokens: 250_000,
    secondsSinceLastCall: 10,
    compactedSinceLastCall: true,
    targetEffort: "low",
  });
  assert.equal(compacted.cacheWarm, false);
  assert.equal(compacted.worthSwitching, true);

  assert.equal(
    isCacheWarm({
      model: frontierSpec,
      prefixTokens: 4096,
      secondsSinceLastCall: 301,
      compactedSinceLastCall: false,
    }),
    false
  );
});

test("sensitive path detection matches payments/ and auth/ across JSON args and prompts", () => {
  assert.equal(matchesSensitivePath(policy, ['{"path":"payments/stripe.ts"}']), true);
  assert.equal(matchesSensitivePath(policy, ["bash", "cat ./auth/tokens.ts"]), true);
  assert.equal(matchesSensitivePath(policy, ["read src/utils/math.ts"]), false);
});

test("dual engines swap cleanly behind DecisionEngine interface", async () => {
  const h = new HeuristicEngine();
  const s = new FeatureScorerEngine();
  const sampleFeatures = {
    turnIndex: 4,
    routingLevel: "turn",
    estimatedPrefixTokens: 6000,
    secondsSinceLastCall: 15,
    compactedSinceLastCall: false,
    consecutiveFailures: 0,
    maxSameFileEdits: 0,
    providerRetryCount: 0,
    recentVerificationPassed: false,
    sensitivePathTouched: false,
    cumulativeCostUsd: 0.01,
    latestUserOrToolText: "read README",
  };
  const ha = await h.advise(sampleFeatures);
  const sa = await s.advise(sampleFeatures);
  assert.equal(ha.suggestedTier, "economy");
  assert.equal(sa.suggestedTier, "economy");
});

test("policy enforces floors, step-up, step-down, and warm penalty over engine advice", () => {
  const economyAdvice = {
    engineName: "mock",
    suggestedTier: "economy",
    suggestedEffort: "low",
    confidence: 0.9,
    rationale: "cheap",
  };

  // Sensitive floor beats cost ceiling and economy advice
  const locked = applyPolicy({
    policy,
    routingEnabled: true,
    activeSpec: frontierSpec,
    features: {
      turnIndex: 3,
      routingLevel: "turn",
      estimatedPrefixTokens: 8000,
      secondsSinceLastCall: 400,
      compactedSinceLastCall: false,
      consecutiveFailures: 0,
      maxSameFileEdits: 0,
      providerRetryCount: 0,
      recentVerificationPassed: true,
      sensitivePathTouched: true,
      cumulativeCostUsd: 2.0,
      latestUserOrToolText: "edit payments/ledger.ts",
    },
    advice: economyAdvice,
  });
  assert.equal(locked.finalSpec.tier, "frontier");
  assert.equal(locked.policyRuleFired, "NO_SWITCH_FLOOR_LOCK");

  // STEP_DOWN_VERIFIED_COLD triggers after verification passes and cache is cold
  const stepDown = applyPolicy({
    policy,
    routingEnabled: true,
    activeSpec: frontierSpec,
    features: {
      turnIndex: 5,
      routingLevel: "turn",
      estimatedPrefixTokens: 12_000,
      secondsSinceLastCall: 350,
      compactedSinceLastCall: false,
      consecutiveFailures: 0,
      maxSameFileEdits: 0,
      providerRetryCount: 0,
      recentVerificationPassed: true,
      sensitivePathTouched: false,
      cumulativeCostUsd: 0.2,
      latestUserOrToolText: "",
    },
    advice: {
      engineName: "mock",
      suggestedTier: "frontier",
      suggestedEffort: "medium",
      confidence: 0.6,
      rationale: "stay",
    },
  });
  assert.equal(stepDown.finalSpec.tier, "economy");
  assert.equal(stepDown.policyRuleFired, "STEP_DOWN_VERIFIED_COLD");
});

test("plugin lifecycle: turn routing, effort escalation, failover, compaction, subtask, receipt", async () => {
  const tmpTraces = fs.mkdtempSync(path.join(os.tmpdir(), "routed-traces-"));
  const subtaskCalls = [];
  const mock = createMockPi();

  const plugin = createRoutedHarnessPlugin({
    policy,
    tracesDir: tmpTraces,
    subtaskRunner: async (params) => {
      subtaskCalls.push(params);
      return {
        output: "Subtask checked helper module cleanly.",
        exitCode: 0,
        latencyMs: 320,
        usage: { inputTokens: 900, cachedInputTokens: 0, outputTokens: 120 },
      };
    },
  });
  plugin(mock.pi);

  // Turn 1: starts on frontier (Turn 1 planning); 2 failing bash tool calls in Turn 1 trigger STEP_UP_FAILURES at turn_end (zero lag)
  await mock.emit("before_agent_start", { prompt: "Fix bug in src/parser.ts" });
  await mock.emit("before_provider_request");
  await mock.emit("tool_execution_end", { toolName: "bash", isError: true, args: { command: "npm test" } });
  await mock.emit("tool_execution_end", { toolName: "bash", isError: true, args: { command: "npm test" } });
  await mock.emit("turn_end", {
    message: { provider: "google", usage: { input: 3000, cacheRead: 0, output: 150 }, stopReason: "toolUse" },
  });
  assert.ok(mock.setThinkingCalls.includes("high"), "turn_end must escalate effort before next provider request");

  // Turn 2: runs with high effort already active on frontier
  await mock.emit("before_provider_request");
  await mock.emit("turn_end", {
    message: { provider: "google", usage: { input: 5000, cacheRead: 4200, output: 200 }, stopReason: "toolUse" },
  });

  // Sub-task delegation while consecutiveFailures >= 2 still obeys STEP_UP_FAILURES (frontier)
  const subtaskTool = mock.tools.get("delegate_subtask");
  assert.ok(subtaskTool, "delegate_subtask tool must be registered");
  const subResultEscalated = await subtaskTool.execute(
    "call-1",
    {
      goal: "Inspect tokenizer edge case",
      spec: "Read src/tokenizer.ts and report boundary condition.",
      files: ["src/tokenizer.ts"],
      readOnly: true,
    },
    undefined,
    undefined,
    mock.ctx
  );
  assert.equal(subtaskCalls.length, 1);
  assert.equal(subtaskCalls[0].model.tier, "frontier");
  assert.match(subResultEscalated.content[0].text, /STEP_UP_FAILURES/);

  // Once verification passes, consecutiveFailures resets and isolated sub-task routes to economy
  await mock.emit("tool_execution_end", { toolName: "bash", isError: false, args: { command: "npm test" } });
  const subResultEconomy = await subtaskTool.execute(
    "call-2",
    {
      goal: "Summarize helper exports",
      spec: "Read src/helpers.ts and list exported functions.",
      files: ["src/helpers.ts"],
      readOnly: true,
    },
    undefined,
    undefined,
    mock.ctx
  );
  assert.equal(subtaskCalls.length, 2);
  assert.equal(subtaskCalls[1].model.tier, "economy");
  assert.match(subResultEconomy.content[0].text, /nvidia\/nemotron-3\.5-lightning-30b-a3b/);

  // Provider 503 retry failover -> switches to economy provider (nvidia) on retry
  await mock.emit("before_provider_request");
  // Simulate 0-token failed turn, then retry triggers before_provider_request while awaitingProviderResponse=true
  await mock.emit("turn_end", { message: { usage: { input: 0, cacheRead: 0, output: 0 } } });
  await mock.emit("before_provider_request");
  assert.ok(mock.setModelCalls.includes(`${economySpec.provider}/${economySpec.id}`));
  await mock.emit("turn_end", {
    message: { usage: { input: 5400, cacheRead: 0, output: 140 } },
  });

  // Verification passes + compaction resets cache
  await mock.emit("session_compact");

  // /route and /route-off commands
  await mock.commands.get("route").handler("", mock.ctx);
  assert.ok(mock.ctx.notifications.length >= 1);
  await mock.commands.get("route-off").handler("", mock.ctx);
  assert.equal(mock.setModelCalls[mock.setModelCalls.length - 1], `${frontierSpec.provider}/${frontierSpec.id}`);

  // End agent and inspect trace JSONL
  await mock.emit("agent_end");
  const jsonlFiles = fs.readdirSync(tmpTraces).filter((f) => f.endsWith(".jsonl") && !f.endsWith(".events.jsonl"));
  assert.equal(jsonlFiles.length, 1);

  const lines = fs
    .readFileSync(path.join(tmpTraces, jsonlFiles[0]), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

  assert.ok(lines.length >= 4);
  assert.ok(lines.every((r) => r.pluginLoaded === true));
  assert.ok(lines.every((r) => r.taskOutcome === "passed"));
  assert.ok(lines.some((r) => r.routingLevel === "subtask" && r.reportedUsage?.inputTokens === 900));
  assert.ok(lines.some((r) => r.policyRuleFired === "STEP_UP_FAILURES"));
  assert.ok(lines.some((r) => r.policyRuleFired === "STEP_UP_PROVIDER_RETRY"));
  assert.equal(
    calculateTokenCostUsd(frontierSpec, 1000, 500, 100),
    Number(((500 / 1e6) * 0.3 + (500 / 1e6) * 0.03 + (100 / 1e6) * 2.5).toFixed(6))
  );
});

test("thought-signature guard blocks switching back to Google after unsigned non-Google toolCall", async () => {
  // Unit check: applyPolicy holds economy when blockGoogleSwitchback=true
  const blocked = applyPolicy({
    policy,
    routingEnabled: true,
    activeSpec: economySpec,
    blockGoogleSwitchback: true,
    features: {
      turnIndex: 4,
      routingLevel: "turn",
      estimatedPrefixTokens: 6000,
      secondsSinceLastCall: 5,
      compactedSinceLastCall: false,
      consecutiveFailures: 2,
      maxSameFileEdits: 0,
      providerRetryCount: 0,
      recentVerificationPassed: false,
      sensitivePathTouched: true,
      cumulativeCostUsd: 0.01,
      latestUserOrToolText: "edit auth/session.ts",
    },
    advice: {
      engineName: "mock",
      suggestedTier: "frontier",
      suggestedEffort: "medium",
      confidence: 0.9,
      rationale: "escalate",
    },
  });
  assert.equal(blocked.finalSpec.provider, economySpec.provider);
  assert.equal(blocked.targetEffort, "high");
  assert.equal(blocked.policyRuleFired, "NO_SWITCH_THOUGHT_SIG_GUARD");

  // Plugin integration: failover to Economy -> unsigned toolCall -> 2 bash failures must NOT call setModel back to google
  const tmpTraces = fs.mkdtempSync(path.join(os.tmpdir(), "routed-thought-sig-"));
  const mock = createMockPi();
  const plugin = createRoutedHarnessPlugin({ policy, tracesDir: tmpTraces });
  plugin(mock.pi);

  await mock.emit("before_agent_start", { prompt: "Fix failing test" });
  await mock.emit("before_provider_request");
  // Trigger 503 failover to Economy provider
  await mock.emit("turn_end", { message: { usage: { input: 0, cacheRead: 0, output: 0 }, stopReason: "error" } });
  await mock.emit("before_provider_request");
  const modelCountAfterFailover = mock.setModelCalls.length;
  assert.equal(mock.setModelCalls[modelCountAfterFailover - 1], `${economySpec.provider}/${economySpec.id}`);

  // Economy provider executes an unsigned toolCall
  await mock.emit("tool_execution_end", { toolName: "bash", isError: true, args: { command: "pytest" } });
  await mock.emit("turn_end", {
    message: {
      provider: economySpec.provider,
      content: [{ type: "toolCall", name: "bash", arguments: { command: "pytest" } }],
      usage: { input: 3200, cacheRead: 0, output: 90 },
      stopReason: "toolUse",
    },
  });

  // 2nd bash failure + sensitive path touch would normally step up to Google
  await mock.emit("before_provider_request");
  await mock.emit("tool_execution_end", { toolName: "bash", isError: true, args: { command: "cat auth/config.ts" } });
  await mock.emit("turn_end", {
    message: {
      provider: economySpec.provider,
      usage: { input: 3800, cacheRead: 0, output: 110 },
      stopReason: "toolUse",
    },
  });

  // Effort escalates to high, model never switches back to Google
  assert.ok(mock.setThinkingCalls.includes("high"));
  assert.equal(
    mock.setModelCalls.slice(modelCountAfterFailover).some((m) => m.startsWith("google/")),
    false
  );

  // Even a provider retry failover while on OpenRouter must not jump back to Google
  await mock.emit("before_provider_request");
  await mock.emit("before_provider_request");
  assert.equal(
    mock.setModelCalls.slice(modelCountAfterFailover).some((m) => m.startsWith("google/")),
    false
  );

  await mock.emit("agent_end", {
    messages: [{ role: "assistant", stopReason: "stop", usage: { input: 3800, output: 110 } }],
  });
  const jsonlFiles = fs.readdirSync(tmpTraces).filter((f) => f.endsWith(".jsonl") && !f.endsWith(".events.jsonl"));
  const lines = fs
    .readFileSync(path.join(tmpTraces, jsonlFiles[0]), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  assert.ok(lines.some((r) => r.policyRuleFired === "NO_SWITCH_THOUGHT_SIG_GUARD"));
});

test("error stopReason on turn_end/agent_end records taskOutcome failed and provider_error", async () => {
  const tmpTraces = fs.mkdtempSync(path.join(os.tmpdir(), "routed-error-outcome-"));
  const mock = createMockPi();
  const plugin = createRoutedHarnessPlugin({ policy, tracesDir: tmpTraces });
  plugin(mock.pi);

  await mock.emit("before_agent_start", { prompt: "Inspect bug" });
  await mock.emit("before_provider_request");
  await mock.emit("turn_end", {
    message: { provider: "google", usage: { input: 2000, cacheRead: 0, output: 80 }, stopReason: "toolUse" },
  });

  await mock.emit("before_provider_request");
  await mock.emit("turn_end", {
    message: {
      provider: "google",
      stopReason: "error",
      errorMessage: "400 INVALID_ARGUMENT: Function call is missing a thought_signature",
      usage: { input: 0, cacheRead: 0, output: 0 },
    },
  });
  await mock.emit("agent_end", {
    messages: [
      {
        role: "assistant",
        stopReason: "error",
        errorMessage: "400 INVALID_ARGUMENT: Function call is missing a thought_signature",
      },
    ],
  });

  const traceFile = fs.readdirSync(tmpTraces).find((f) => f.endsWith(".jsonl") && !f.endsWith(".events.jsonl"));
  const eventsFile = fs.readdirSync(tmpTraces).find((f) => f.endsWith(".events.jsonl"));
  assert.ok(traceFile && eventsFile);

  const decisions = fs
    .readFileSync(path.join(tmpTraces, traceFile), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const events = fs
    .readFileSync(path.join(tmpTraces, eventsFile), "utf-8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

  assert.ok(decisions.every((d) => d.taskOutcome === "failed"));
  assert.ok(events.some((e) => e.type === "provider_error"));
});
