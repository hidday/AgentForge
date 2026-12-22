import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/tmp",
    timeoutMs: 1000,
    stdinData: "",
    ...overrides,
  };
}

function extractPayload(stdout: string): { stage: string; success: boolean } {
  const begin = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = stdout.slice(begin, end).trim();
  return JSON.parse(json) as { stage: string; success: boolean };
}

describe("createMockProcessHandler", () => {
  it("routes claude + answer-researcher stdin to the answer-researcher output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ stdinData: "This is an answer-researcher task: open questions to research" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("routes claude + plan-reviser stdin to the plan-reviser output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ stdinData: "You are the lead engineer performing a plan revision" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("routes claude + planner stdin to the planner output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ stdinData: "You are the planner. Produce an implementation plan." }),
    );
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes claude + remediation stdin to the remediation output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "Please remediate the findings" }));
    expect(extractPayload(result.stdout).stage).toBe("remediation");
  });

  it("defaults claude stdin with no recognized keyword to the executor output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "implement the feature" }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("recognizes a command ending in /claude as the claude command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ command: "/usr/local/bin/claude", stdinData: "planner task" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes codex + plan-reviewer stdin to the plan-reviewer output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ command: "codex", stdinData: "the plan under review needs assessment" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("alternates codex code-review calls between changes_requested and approved", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(baseOptions({ command: "codex", stdinData: "review this diff" }));
    const second = await handler(baseOptions({ command: "codex", stdinData: "review this diff" }));

    const firstPayload = extractPayload(first.stdout) as { payload?: { overallVerdict?: string } };
    const secondPayload = extractPayload(second.stdout) as { payload?: { overallVerdict?: string } };

    expect(firstPayload.payload?.overallVerdict).toBe("changes_requested");
    expect(secondPayload.payload?.overallVerdict).toBe("approved");
  });

  it("recognizes a command ending in /codex as the codex command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ command: "/usr/local/bin/codex", stdinData: "review this diff" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("reviewer");
  });

  it("keeps separate call counters for the plan-reviewer and code-review branches within one handler", async () => {
    const handler = createMockProcessHandler();
    // A plan-review call should not consume a code-review call slot.
    await handler(baseOptions({ command: "codex", stdinData: "plan review requested" }));
    const first = await handler(baseOptions({ command: "codex", stdinData: "review this diff" }));
    const firstPayload = extractPayload(first.stdout) as { payload?: { overallVerdict?: string } };
    expect(firstPayload.payload?.overallVerdict).toBe("changes_requested");
  });

  it("returns a failure envelope with stage 'planner' for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "some-other-cli", stdinData: "anything" }));
    const payload = extractPayload(result.stdout) as { success: boolean; stage: string; payload: unknown };
    expect(payload.success).toBe(false);
    expect(payload.stage).toBe("planner");
  });

  it("uses a fresh call counter per handler instance (no cross-instance state leakage)", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();
    await handlerA(baseOptions({ command: "codex", stdinData: "review this diff" }));
    const resultB = await handlerB(baseOptions({ command: "codex", stdinData: "review this diff" }));
    const payloadB = extractPayload(resultB.stdout) as { payload?: { overallVerdict?: string } };
    expect(payloadB.payload?.overallVerdict).toBe("changes_requested");
  });
});
