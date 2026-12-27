import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function baseOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/repo",
    timeoutMs: 120_000,
    ...overrides,
  };
}

function extractPayload(stdout: string): { success: boolean; stage: string; payload: unknown } {
  const begin = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  expect(begin).toBeGreaterThan(STRUCTURED_OUTPUT_BEGIN.length - 1);
  expect(end).toBeGreaterThan(begin);
  return JSON.parse(stdout.slice(begin, end).trim());
}

describe("createMockProcessHandler", () => {
  it("returns well-formed process metadata alongside stdout", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "implementation plan please" }));

    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
  });

  describe("claude command routing", () => {
    it("routes 'answer-researcher' stdin to the answer-researcher output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "claude", stdinData: "You are the answer-researcher" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.success).toBe(true);
      expect(payload.stage).toBe("answer-researcher");
    });

    it("routes 'open questions to research' stdin to the answer-researcher output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "/usr/local/bin/claude", stdinData: "Open questions to research:" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("answer-researcher");
    });

    it("routes 'plan revision' stdin to the plan-reviser output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ stdinData: "Produce a plan revision" }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("plan-reviser");
    });

    it("routes 'lead engineer' stdin to the plan-reviser output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ stdinData: "You are the lead engineer" }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("plan-reviser");
    });

    it("routes 'implementation plan' stdin to the planner output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ stdinData: "Write an implementation plan" }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("planner");
      expect(payload.payload).toMatchObject({ planVersion: 1 });
    });

    it("routes 'remediat' stdin to the remediation output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ stdinData: "Please remediate the findings" }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("remediation");
    });

    it("falls back to the executor output for unrecognized claude stdin", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(baseOptions({ stdinData: "do the thing" }));
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("executor");
    });
  });

  describe("codex command routing", () => {
    it("routes 'plan under review' stdin to the plan-reviewer output", async () => {
      const handler = createMockProcessHandler();
      const result = await handler(
        baseOptions({ command: "codex", stdinData: "the plan under review is attached" }),
      );
      const payload = extractPayload(result.stdout);
      expect(payload.stage).toBe("plan-reviewer");
    });

    it("returns changes_requested on the first code-review call and approved on the second", async () => {
      const handler = createMockProcessHandler();
      const first = await handler(baseOptions({ command: "/opt/bin/codex", stdinData: "review this diff" }));
      const second = await handler(baseOptions({ command: "/opt/bin/codex", stdinData: "review this diff" }));

      const firstPayload = extractPayload(first.stdout) as { payload: { overallVerdict: string } };
      const secondPayload = extractPayload(second.stdout) as { payload: { overallVerdict: string } };

      expect(firstPayload.stage).toBe("reviewer");
      expect(firstPayload.payload.overallVerdict).toBe("changes_requested");
      expect(secondPayload.stage).toBe("reviewer");
      expect(secondPayload.payload.overallVerdict).toBe("approved");
    });

    it("tracks code-review call counts independently per handler instance", async () => {
      const handlerA = createMockProcessHandler();
      const handlerB = createMockProcessHandler();

      await handlerA(baseOptions({ command: "codex", stdinData: "review this diff" }));
      const firstOnB = await handlerB(baseOptions({ command: "codex", stdinData: "review this diff" }));

      const payload = extractPayload(firstOnB.stdout) as { payload: { overallVerdict: string } };
      expect(payload.payload.overallVerdict).toBe("changes_requested");
    });
  });

  it("returns a failure payload for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "bash", stdinData: "irrelevant" }));
    const payload = extractPayload(result.stdout);
    expect(payload).toEqual({ success: false, stage: "planner", payload: {} });
  });

  it("treats a missing stdinData as an empty string without throwing", async () => {
    const handler = createMockProcessHandler();
    const options = baseOptions();
    delete options.stdinData;
    const result = await handler(options);
    const payload = extractPayload(result.stdout);
    expect(payload.stage).toBe("executor");
  });
});
