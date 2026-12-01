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

function extractStage(stdout: string): string {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = JSON.parse(stdout.slice(start, end));
  return json.stage;
}

describe("createMockProcessHandler", () => {
  it("returns a ProcessResult with exitCode 0, empty stderr, and a plausible durationMs", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "implementation plan please" }));

    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
  });

  it("routes claude + answer-researcher stdin to the answer-researcher output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ command: "/usr/local/bin/claude", stdinData: "please act as answer-researcher" }),
    );
    expect(extractStage(result.stdout)).toBe("answer-researcher");
  });

  it("routes claude + 'open questions to research' stdin to the answer-researcher output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      baseOptions({ stdinData: "Here are the Open Questions To Research for this run" }),
    );
    expect(extractStage(result.stdout)).toBe("answer-researcher");
  });

  it("routes claude + 'plan revision'/'plan-reviser'/'lead engineer' stdin to the plan-reviser output", async () => {
    const handler = createMockProcessHandler();
    for (const phrase of ["this is a plan revision", "act as plan-reviser", "you are the lead engineer"]) {
      const result = await handler(baseOptions({ stdinData: phrase }));
      expect(extractStage(result.stdout)).toBe("plan-reviser");
    }
  });

  it("routes claude + 'planner'/'implementation plan' stdin to the planner output", async () => {
    const handler = createMockProcessHandler();
    const byPlanner = await handler(baseOptions({ stdinData: "act as planner" }));
    expect(extractStage(byPlanner.stdout)).toBe("planner");

    const byImplPlan = await handler(baseOptions({ stdinData: "write an implementation plan" }));
    expect(extractStage(byImplPlan.stdout)).toBe("planner");
  });

  it("routes claude + 'remediat' stdin to the remediation output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "please remediate the review findings" }));
    expect(extractStage(result.stdout)).toBe("remediation");
  });

  it("routes claude with no matching keyword to the executor output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "implement the feature end to end" }));
    expect(extractStage(result.stdout)).toBe("executor");
  });

  it("routes claude with no stdinData at all to the executor output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: undefined }));
    expect(extractStage(result.stdout)).toBe("executor");
  });

  it("matches the command by exact 'claude' as well as a path ending in /claude", async () => {
    const handler = createMockProcessHandler();
    const exact = await handler(baseOptions({ command: "claude", stdinData: "planner" }));
    expect(extractStage(exact.stdout)).toBe("planner");
  });

  it("routes codex + 'plan review' stdin to the plan-reviewer output on every call", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(baseOptions({ command: "codex", stdinData: "plan under review" }));
    const second = await handler(baseOptions({ command: "codex", stdinData: "act as plan-reviewer" }));
    expect(extractStage(first.stdout)).toBe("plan-reviewer");
    expect(extractStage(second.stdout)).toBe("plan-reviewer");
  });

  it("routes codex code-review calls to changes_requested first, then approved on the second call", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(baseOptions({ command: "/usr/bin/codex", stdinData: "review this code" }));
    const second = await handler(baseOptions({ command: "/usr/bin/codex", stdinData: "review this code" }));
    const third = await handler(baseOptions({ command: "/usr/bin/codex", stdinData: "review this code" }));

    expect(extractStage(first.stdout)).toBe("reviewer");
    const firstPayload = JSON.parse(
      first.stdout.slice(
        first.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        first.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(firstPayload.payload.overallVerdict).toBe("changes_requested");

    const secondPayload = JSON.parse(
      second.stdout.slice(
        second.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        second.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(secondPayload.payload.overallVerdict).toBe("approved");

    const thirdPayload = JSON.parse(
      third.stdout.slice(
        third.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        third.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(thirdPayload.payload.overallVerdict).toBe("approved");
  });

  it("keeps separate call-count state per handler instance", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();

    const aFirst = await handlerA(baseOptions({ command: "codex", stdinData: "review this code" }));
    const bFirst = await handlerB(baseOptions({ command: "codex", stdinData: "review this code" }));

    const aPayload = JSON.parse(
      aFirst.stdout.slice(
        aFirst.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        aFirst.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    const bPayload = JSON.parse(
      bFirst.stdout.slice(
        bFirst.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        bFirst.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    // Both are "first calls" on independent handler instances, so both get changes_requested.
    expect(aPayload.payload.overallVerdict).toBe("changes_requested");
    expect(bPayload.payload.overallVerdict).toBe("changes_requested");
  });

  it("falls back to a failed planner payload when the command is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ command: "/usr/bin/bash", stdinData: "anything" }));
    const payload = JSON.parse(
      result.stdout.slice(
        result.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        result.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(payload.success).toBe(false);
    expect(payload.stage).toBe("planner");
    expect(payload.payload).toEqual({});
  });

  it("matches stdin case-insensitively", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(baseOptions({ stdinData: "PLEASE REMEDIATE THIS" }));
    expect(extractStage(result.stdout)).toBe("remediation");
  });
});
