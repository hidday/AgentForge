import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return { command: "claude", args: [], cwd: "/work", timeoutMs: 1000, ...overrides };
}

function extractPayload(stdout: string): { stage: string; payload: Record<string, unknown> } {
  const match = /BEGIN_STRUCTURED_OUTPUT\n([\s\S]*?)\nEND_STRUCTURED_OUTPUT/.exec(stdout);
  if (!match) throw new Error("no structured output block found");
  return JSON.parse(match[1]!) as { stage: string; payload: Record<string, unknown> };
}

describe("createMockProcessHandler", () => {
  it("resolves successfully with exitCode 0 and a plausible duration", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions());

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("");
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
  });

  it("routes claude-code with no distinguishing keywords to the executor output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "just implement the feature" }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it.each([
    ["answer-researcher", "answer-researcher"],
    ["open questions to research", "answer-researcher"],
    ["plan revision", "plan-reviser"],
    ["plan-reviser", "plan-reviser"],
    ["lead engineer", "plan-reviser"],
    ["planner", "planner"],
    ["implementation plan", "planner"],
    ["remediate the findings", "remediation"],
  ])("routes claude stdin containing %s to stage %s", async (keyword, expectedStage) => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "claude", stdinData: keyword }));
    expect(extractPayload(result.stdout).stage).toBe(expectedStage);
  });

  it("matches command by suffix (e.g. a full path to the claude binary)", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "/usr/local/bin/claude", stdinData: "planner" }));
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes codex with plan-review keywords to the plan-reviewer output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "codex", stdinData: "the plan under review" }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("routes the first codex code-review call to changes_requested and the second to approved", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(baseOptions({ command: "codex", stdinData: "review the diff" }));
    const second = await handler(baseOptions({ command: "codex", stdinData: "review the diff" }));

    const firstPayload = extractPayload(first.stdout);
    const secondPayload = extractPayload(second.stdout);
    expect(firstPayload.stage).toBe("reviewer");
    expect(firstPayload.payload.overallVerdict).toBe("changes_requested");
    expect(secondPayload.payload.overallVerdict).toBe("approved");
  });

  it("keeps independent call counters per handler instance", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();

    const aFirst = extractPayload((await handlerA(baseOptions({ command: "codex" }))).stdout);
    const bFirst = extractPayload((await handlerB(baseOptions({ command: "codex" }))).stdout);

    expect(aFirst.payload.overallVerdict).toBe("changes_requested");
    expect(bFirst.payload.overallVerdict).toBe("changes_requested");
  });

  it("falls back to a failed planner payload for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "unknown-cli" }));

    const payload = extractPayload(result.stdout);
    expect(payload.stage).toBe("planner");
    expect((payload as unknown as { success: boolean }).success).toBe(false);
  });

  it("treats missing stdinData as an empty string without throwing", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "claude", stdinData: undefined }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });
});
