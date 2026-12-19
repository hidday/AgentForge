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
    ...overrides,
  };
}

function extractPayload(stdout: string): { success: boolean; stage: string; payload: unknown } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = stdout.slice(start, end).trim();
  return JSON.parse(json) as { success: boolean; stage: string; payload: unknown };
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed ProcessResult with structured output markers", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "You are the planner. implementation plan" }));

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_END);
  });

  describe("claude command routing", () => {
    it.each([
      ["answer-researcher", "Acting as answer-researcher for this run"],
      ["answer-researcher (alt phrasing)", "Here are the open questions to research"],
    ])("routes %s input to the answer-researcher output", async (_label, stdinData) => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("answer-researcher");
    });

    it.each([
      ["plan revision", "This is a plan revision task"],
      ["plan-reviser", "You are the plan-reviser"],
      ["lead engineer", "You are acting as lead engineer"],
    ])("routes %s input to the plan-reviser output", async (_label, stdinData) => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("plan-reviser");
    });

    it.each([
      ["planner", "You are the planner"],
      ["implementation plan", "Write an implementation plan"],
    ])("routes %s input to the planner output", async (_label, stdinData) => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("planner");
    });

    it("routes 'remediat'-containing input to the remediation output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "Please remediate the findings" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("remediation");
    });

    it("defaults to the executor output when no known keyword matches", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "Implement the feature now" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("executor");
    });

    it("is case-insensitive and matches a command that merely ends with 'claude'", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "/usr/local/bin/claude", stdinData: "PLANNER task" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("planner");
    });

    it("handles stdinData being undefined", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData: undefined }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("executor");
    });
  });

  describe("codex command routing", () => {
    it("routes plan-review input to the plan-reviewer output on every call", async () => {
      const handler = createMockProcessHandler();
      for (const stdinData of [
        "This plan review needs your attention",
        "You are the plan-reviewer",
        "The plan under review follows",
      ]) {
        const result = await handler(baseOptions({ command: "codex", stdinData }));
        const payload = extractPayload(result.stdout);
        expect(payload.stage).toBe("plan-reviewer");
        expect(payload.payload).toMatchObject({ overallVerdict: "changes_requested" });
      }
    });

    it("returns changes_requested on the first code-review call and approved on the second", async () => {
      const handler = createMockProcessHandler();
      const first = await handler(baseOptions({ command: "codex", stdinData: "Review this diff" }));
      const second = await handler(baseOptions({ command: "codex", stdinData: "Review this diff" }));

      const firstPayload = extractPayload(first.stdout);
      const secondPayload = extractPayload(second.stdout);

      expect(firstPayload.stage).toBe("reviewer");
      expect((firstPayload.payload as { overallVerdict: string }).overallVerdict).toBe(
        "changes_requested",
      );
      expect(secondPayload.stage).toBe("reviewer");
      expect((secondPayload.payload as { overallVerdict: string }).overallVerdict).toBe("approved");
    });

    it("keeps returning approved on a third and later code-review call", async () => {
      const handler = createMockProcessHandler();
      await handler(baseOptions({ command: "codex", stdinData: "Review this diff" }));
      await handler(baseOptions({ command: "codex", stdinData: "Review this diff" }));
      const third = await handler(baseOptions({ command: "codex", stdinData: "Review this diff" }));

      const payload = extractPayload(third.stdout);
      expect((payload.payload as { overallVerdict: string }).overallVerdict).toBe("approved");
    });

    it("tracks call counts independently per handler instance", async () => {
      const handlerA = createMockProcessHandler();
      const handlerB = createMockProcessHandler();

      await handlerA(baseOptions({ command: "codex", stdinData: "Review this diff" }));
      const bFirst = await handlerB(baseOptions({ command: "codex", stdinData: "Review this diff" }));

      const payload = extractPayload(bFirst.stdout);
      expect((payload.payload as { overallVerdict: string }).overallVerdict).toBe(
        "changes_requested",
      );
    });

    it("matches a command that merely ends with 'codex'", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "/usr/local/bin/codex", stdinData: "plan-reviewer task" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("plan-reviewer");
    });
  });

  it("returns an unsuccessful planner-stage payload for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "cursor", stdinData: "anything" }));
    const payload = extractPayload(result.stdout);
    expect(payload.success).toBe(false);
    expect(payload.stage).toBe("planner");
    expect(payload.payload).toEqual({});
  });
});
