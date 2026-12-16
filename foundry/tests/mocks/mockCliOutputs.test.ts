import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

function baseOptions(overrides: Partial<ProcessSpawnOptions>): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/repo",
    timeoutMs: 120_000,
    ...overrides,
  };
}

function parsePayload(stdout: string): { success: boolean; stage: string; payload: unknown } {
  const begin = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  expect(begin).toBeGreaterThan(STRUCTURED_OUTPUT_BEGIN.length - 1);
  expect(end).toBeGreaterThan(begin);
  return JSON.parse(stdout.slice(begin, end).trim());
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed ProcessResult shape on every call", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ command: "claude", stdinData: "implementation plan" }),
    );

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
  });

  describe("claude command routing (by stdin content)", () => {
    it.each([
      ["answer-researcher", "answer-researcher"],
      ["open questions to research", "answer-researcher"],
    ])("routes %s to the answer-researcher mock output", async (needle) => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData: needle }));
      expect(parsePayload(result.stdout).stage).toBe("answer-researcher");
    });

    it.each([["plan revision"], ["plan-reviser"], ["lead engineer"]])(
      "routes %s to the plan-reviser mock output",
      async (needle) => {
        const handler = createMockProcessHandler();
        const result = await handler(baseOptions({ command: "claude", stdinData: needle }));
        expect(parsePayload(result.stdout).stage).toBe("plan-reviser");
      },
    );

    it.each([["planner"], ["implementation plan"]])(
      "routes %s to the planner mock output",
      async (needle) => {
        const handler = createMockProcessHandler();
        const result = await handler(baseOptions({ command: "claude", stdinData: needle }));
        expect(parsePayload(result.stdout).stage).toBe("planner");
      },
    );

    it("routes content mentioning remediation to the remediation mock output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "please remediate the findings" }),
      );
      expect(parsePayload(result.stdout).stage).toBe("remediation");
    });

    it("falls back to the executor mock output for unrecognized claude stdin", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "do the implementation work" }),
      );
      expect(parsePayload(result.stdout).stage).toBe("executor");
    });

    it("matches regardless of input casing", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "ANSWER-RESEARCHER" }),
      );
      expect(parsePayload(result.stdout).stage).toBe("answer-researcher");
    });

    it("treats a command path ending in /claude as the claude CLI", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "/usr/local/bin/claude", stdinData: "planner" }),
      );
      expect(parsePayload(result.stdout).stage).toBe("planner");
    });

    it("handles missing stdinData as empty content, falling back to executor", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "claude", stdinData: undefined }));
      expect(parsePayload(result.stdout).stage).toBe("executor");
    });
  });

  describe("codex command routing (by stdin content and call order)", () => {
    it.each([["plan review"], ["plan-reviewer"], ["plan under review"]])(
      "routes %s to the plan-reviewer mock output",
      async (needle) => {
        const handler = createMockProcessHandler();
        const result = await handler(baseOptions({ command: "codex", stdinData: needle }));
        expect(parsePayload(result.stdout).stage).toBe("plan-reviewer");
      },
    );

    it("returns changes_requested on the first code-review call and approved on the second, per handler instance", async () => {
      const handler = createMockProcessHandler();

      const first = await handler(baseOptions({ command: "codex", stdinData: "review this diff" }));
      const firstPayload = parsePayload(first.stdout).payload as { overallVerdict: string };
      expect(parsePayload(first.stdout).stage).toBe("reviewer");
      expect(firstPayload.overallVerdict).toBe("changes_requested");

      const second = await handler(
        baseOptions({ command: "codex", stdinData: "review this diff" }),
      );
      const secondPayload = parsePayload(second.stdout).payload as { overallVerdict: string };
      expect(secondPayload.overallVerdict).toBe("approved");

      const third = await handler(baseOptions({ command: "codex", stdinData: "review this diff" }));
      const thirdPayload = parsePayload(third.stdout).payload as { overallVerdict: string };
      expect(thirdPayload.overallVerdict).toBe("approved");
    });

    it("tracks the code-review call counter independently per handler instance", async () => {
      const handlerA = createMockProcessHandler();
      const handlerB = createMockProcessHandler();

      const aFirst = await handlerA(baseOptions({ command: "codex", stdinData: "review" }));
      expect(
        (parsePayload(aFirst.stdout).payload as { overallVerdict: string }).overallVerdict,
      ).toBe("changes_requested");

      // A fresh handler instance should restart its own call counter at 1,
      // independent of handlerA's prior calls.
      const bFirst = await handlerB(baseOptions({ command: "codex", stdinData: "review" }));
      expect(
        (parsePayload(bFirst.stdout).payload as { overallVerdict: string }).overallVerdict,
      ).toBe("changes_requested");
    });

    it("treats a command path ending in /codex as the codex CLI", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "/usr/local/bin/codex", stdinData: "plan review" }),
      );
      expect(parsePayload(result.stdout).stage).toBe("plan-reviewer");
    });
  });

  describe("unrecognized command", () => {
    it("returns a failure envelope for a command that is neither claude nor codex", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ command: "cursor", stdinData: "anything" }));

      const parsed = parsePayload(result.stdout);
      expect(parsed.success).toBe(false);
      expect(parsed.stage).toBe("planner");
      expect(parsed.payload).toEqual({});
    });
  });
});
