import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { SubtaskRunParams, SubtaskRunResult } from "./types.js";

/**
 * Resolve the Pi CLI command/script to spawn for isolated child sub-tasks.
 * Pattern adapted from @earendil-works/pi-coding-agent examples/extensions/subagent/index.ts.
 */
function getPiInvocation(args: string[]): { command: string; args: string[] } {
  const currentScript = process.argv[1];
  const isBunVirtual =
    currentScript !== undefined &&
    (currentScript.startsWith("/$bunfs/root/") || /^[A-Za-z]:[\\/]~BUN[\\/]root[\\/]/.test(currentScript));
  if (currentScript && !isBunVirtual && fs.existsSync(currentScript)) {
    return { command: process.execPath, args: [currentScript, ...args] };
  }

  const execName = path.basename(process.execPath).toLowerCase();
  if (!/^(node|bun)(\.exe)?$/.test(execName)) {
    return { command: process.execPath, args };
  }
  return { command: "pi", args };
}

/**
 * Build the self-contained prompt handed to a fresh-context sub-task Pi process.
 */
export function buildSubtaskSpecPrompt(params: Pick<SubtaskRunParams, "goal" | "spec" | "files">): string {
  const filesSection =
    params.files && params.files.length > 0
      ? `Relevant files:\n${params.files.map((f) => `- ${f}`).join("\n")}\n\n`
      : "";
  return (
    `Sub-task Goal: ${params.goal}\n\n` +
    filesSection +
    `Specification & Constraints:\n${params.spec}\n\n` +
    `Work independently using only the specification above and repository files, and return a concise, factual summary of findings or changes.`
  );
}

/**
 * Execute an isolated sub-task in a fresh Pi process (--no-session --no-extensions)
 * so the child never inherits the parent's conversation history or recursively loads the router.
 */
export async function runIsolatedSubtask(params: SubtaskRunParams): Promise<SubtaskRunResult> {
  const startMs = Date.now();
  const allowedTools = params.readOnly ? "read,grep,find,ls" : "read,bash,edit,write";
  const promptText = buildSubtaskSpecPrompt(params);

  const cliArgs = [
    "--mode",
    "json",
    "-p",
    "--no-session",
    "--no-extensions",
    "--model",
    `${params.model.provider}/${params.model.id}`,
    "--thinking",
    params.effort,
    "--tools",
    allowedTools,
    "--",
    promptText,
  ];

  const invocation = getPiInvocation(cliArgs);

  return new Promise<SubtaskRunResult>((resolve, reject) => {
    let buffer = "";
    let stderr = "";
    let inputTokens = 0;
    let cachedInputTokens = 0;
    let outputTokens = 0;
    let lastAssistantText = "";

    const processLine = (line: string) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (event?.type !== "message_end" || event?.message?.role !== "assistant") return;
      const msg = event.message;
      const usage = msg.usage;
      if (usage) {
        inputTokens += Number(usage.input ?? usage.inputTokens ?? 0);
        cachedInputTokens += Number(usage.cacheRead ?? usage.cachedInputTokens ?? 0);
        outputTokens += Number(usage.output ?? usage.outputTokens ?? 0);
      }
      if (Array.isArray(msg.content)) {
        const textParts = msg.content
          .filter((p: any) => p?.type === "text" && typeof p.text === "string")
          .map((p: any) => p.text);
        if (textParts.length > 0) {
          lastAssistantText = textParts.join("\n");
        }
      }
    };

    const proc = spawn(invocation.command, invocation.args, {
      cwd: params.cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });

    const onAbort = () => {
      proc.kill("SIGTERM");
    };
    if (params.signal) {
      if (params.signal.aborted) {
        proc.kill("SIGTERM");
      } else {
        params.signal.addEventListener("abort", onAbort, { once: true });
      }
    }

    proc.stdout?.on("data", (chunk) => {
      const lines = chunk.toString().split("\n");
      lines[0] = buffer + lines[0];
      buffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    });

    proc.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    proc.on("error", (err) => {
      if (params.signal) params.signal.removeEventListener("abort", onAbort);
      reject(err);
    });

    proc.on("close", (code) => {
      if (params.signal) params.signal.removeEventListener("abort", onAbort);
      if (buffer.trim()) processLine(buffer);
      resolve({
        output: lastAssistantText || stderr.trim() || "(sub-task produced no text output)",
        exitCode: code ?? 1,
        latencyMs: Date.now() - startMs,
        usage: {
          inputTokens,
          cachedInputTokens,
          outputTokens,
        },
      });
    });
  });
}
