import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import {
  STRUCTURED_OUTPUT_BEGIN,
  STRUCTURED_OUTPUT_END,
} from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function opts(overrides: Partial<ProcessSpawnOptions>): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/tmp",
    timeoutMs: 1000,
    ...overrides,
  };
}

function extractPayload(stdout: string): { stage: string; payload: unknown; success: boolean } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  return JSON.parse(stdout.slice(start, end).trim());
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed successful ProcessResult shape", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "implement this" }));

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("");
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
  });

  it("routes claude stdin mentioning answer-researcher to the answer-researcher payload", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "You are the answer-researcher agent" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("answer-researcher");
  });

  it("routes claude stdin mentioning plan revision to the plan-reviser payload", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "Please perform a plan revision now" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("plan-reviser");
  });

  it("routes claude stdin mentioning planner/implementation plan to the planner payload", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "Produce an implementation plan for this issue" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("planner");
  });

  it("routes claude stdin mentioning remediation to the remediation payload", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "Please remediate the review findings" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("remediation");
  });

  it("falls back to the executor payload for unrecognized claude stdin content", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "just go implement the feature" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("executor");
  });

  it("matches a command ending in /claude the same as a bare 'claude' command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "/usr/local/bin/claude", stdinData: "implement" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("executor");
  });

  it("routes codex stdin mentioning plan review to the plan-reviewer payload", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "codex", stdinData: "This plan under review needs feedback" }),
    );
    const body = extractPayload(result.stdout);
    expect(body.stage).toBe("plan-reviewer");
  });

  it("returns changes_requested on the first codex code-review call and approved on the second", async () => {
    const handler = createMockProcessHandler();

    const first = await handler(opts({ command: "codex", stdinData: "review this diff" }));
    const firstBody = extractPayload(first.stdout) as {
      stage: string;
      payload: { overallVerdict: string };
    };
    expect(firstBody.stage).toBe("reviewer");
    expect(firstBody.payload.overallVerdict).toBe("changes_requested");

    const second = await handler(opts({ command: "codex", stdinData: "review this diff again" }));
    const secondBody = extractPayload(second.stdout) as {
      stage: string;
      payload: { overallVerdict: string };
    };
    expect(secondBody.stage).toBe("reviewer");
    expect(secondBody.payload.overallVerdict).toBe("approved");
  });

  it("keeps separate call-count state per handler instance", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();

    const aFirst = extractPayload(
      (await handlerA(opts({ command: "codex", stdinData: "review" }))).stdout,
    ) as { payload: { overallVerdict: string } };
    const bFirst = extractPayload(
      (await handlerB(opts({ command: "codex", stdinData: "review" }))).stdout,
    ) as { payload: { overallVerdict: string } };

    expect(aFirst.payload.overallVerdict).toBe("changes_requested");
    expect(bFirst.payload.overallVerdict).toBe("changes_requested");
  });

  it("returns a failure payload for a command that is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "cursor", stdinData: "anything" }));
    const body = extractPayload(result.stdout) as { success: boolean; stage: string };
    expect(body.success).toBe(false);
    expect(body.stage).toBe("planner");
  });
});
