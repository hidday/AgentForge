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

function extractStagePayload(stdout: string): { stage: string; payload: unknown } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = JSON.parse(stdout.slice(start, end)) as { stage: string; payload: unknown };
  return json;
}

describe("createMockProcessHandler", () => {
  it("routes a claude command mentioning 'planner' to the planner mock output", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(
      baseOptions({ command: "claude", stdinData: "You are the planner. Build an implementation plan." }),
    );

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("planner");
  });

  it("routes a claude command mentioning 'answer-researcher' to the answer-researcher mock output", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(
      baseOptions({ stdinData: "answer-researcher: open questions to research" }),
    );

    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("answer-researcher");
  });

  it("routes a claude command mentioning plan revision to the plan-reviser mock output", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(baseOptions({ stdinData: "You are the lead engineer doing a plan revision" }));

    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("plan-reviser");
  });

  it("routes a claude command mentioning remediation to the remediation mock output", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(baseOptions({ stdinData: "please remediate the review findings" }));

    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("remediation");
  });

  it("falls back to the executor mock output for an unrecognized claude prompt", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(baseOptions({ stdinData: "just implement the feature please" }));

    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("executor");
  });

  it("routes a codex command mentioning plan review to the plan-reviewer mock output", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(
      baseOptions({ command: "codex", stdinData: "the plan under review needs your verdict" }),
    );

    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("plan-reviewer");
  });

  it("alternates codex code-review verdicts: first call changes_requested, second approved, scoped per handler instance", async () => {
    const handler = createMockProcessHandler();

    const first = extractStagePayload(
      (await handler(baseOptions({ command: "codex", stdinData: "review this diff" }))).stdout,
    );
    const second = extractStagePayload(
      (await handler(baseOptions({ command: "codex", stdinData: "review this diff again" }))).stdout,
    );

    expect((first.payload as { overallVerdict: string }).overallVerdict).toBe("changes_requested");
    expect((second.payload as { overallVerdict: string }).overallVerdict).toBe("approved");
  });

  it("resets call-count state for each new handler instance", async () => {
    const handlerA = createMockProcessHandler();
    await handlerA(baseOptions({ command: "codex", stdinData: "review this diff" }));

    const handlerB = createMockProcessHandler();
    const result = await handlerB(baseOptions({ command: "codex", stdinData: "review this diff" }));

    const { payload } = extractStagePayload(result.stdout);
    expect((payload as { overallVerdict: string }).overallVerdict).toBe("changes_requested");
  });

  it("returns a failure payload for a command that is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(baseOptions({ command: "cursor-agent" }));

    const parsed = JSON.parse(
      result.stdout.slice(
        result.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        result.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    ) as { success: boolean; stage: string };
    expect(parsed.success).toBe(false);
    expect(parsed.stage).toBe("planner");
  });

  it("recognizes a bare 'claude' command (not just a path ending in it)", async () => {
    const handler = createMockProcessHandler();

    const result = await handler(baseOptions({ command: "claude", stdinData: "planner please" }));

    expect(result.exitCode).toBe(0);
    const { stage } = extractStagePayload(result.stdout);
    expect(stage).toBe("planner");
  });
});
