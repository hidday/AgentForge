import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

function opts(overrides: Partial<ProcessSpawnOptions>): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/workspace",
    timeoutMs: 1000,
    ...overrides,
  };
}

function extractPayload(stdout: string): { success: boolean; stage: string; payload: unknown } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  return JSON.parse(stdout.slice(start, end).trim());
}

describe("createMockProcessHandler shape", () => {
  it("returns a well-formed ProcessResult", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "planner task" }));
    expect(result.stderr).toBe("");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.durationMs).toBeLessThan(2000);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_END);
  });
});

describe("createMockProcessHandler claude dispatch", () => {
  it("routes answer-researcher prompts via the 'answer-researcher' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "/usr/local/bin/claude", stdinData: "Stage: answer-researcher" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("routes answer-researcher prompts via the 'open questions to research' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "Here are the Open Questions To Research" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("routes plan-revision prompts via the 'plan revision' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "produce a plan revision" }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("routes plan-revision prompts via the 'plan-reviser' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "you are the plan-reviser" }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("routes plan-revision prompts via the 'lead engineer' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "you are the lead engineer" }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("routes planner prompts via the 'planner' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "you are the planner" }));
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes planner prompts via the 'implementation plan' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "write an implementation plan" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes remediation prompts via the 'remediat' substring", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "begin remediation now" }));
    expect(extractPayload(result.stdout).stage).toBe("remediation");
  });

  it("falls back to the executor output when no claude keyword matches", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "just implement it" }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("falls back to the executor output when stdinData is omitted", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude" }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });
});

describe("createMockProcessHandler codex dispatch", () => {
  it("routes plan-review prompts via the 'plan review' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "codex", stdinData: "run the plan review" }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("routes plan-review prompts via the 'plan-reviewer' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "/usr/bin/codex", stdinData: "you are the plan-reviewer" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("routes plan-review prompts via the 'plan under review' keyword", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "codex", stdinData: "the plan under review needs a look" }),
    );
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("returns changes_requested on the first code-review call and approved thereafter, per handler instance", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(opts({ command: "codex", stdinData: "review this code change" }));
    const second = await handler(opts({ command: "codex", stdinData: "review this code change" }));
    const third = await handler(opts({ command: "codex", stdinData: "review this code change" }));

    const firstPayload = extractPayload(first.stdout) as {
      payload: { overallVerdict: string };
    };
    const secondPayload = extractPayload(second.stdout) as {
      payload: { overallVerdict: string };
    };
    const thirdPayload = extractPayload(third.stdout) as {
      payload: { overallVerdict: string };
    };

    expect(firstPayload.payload.overallVerdict).toBe("changes_requested");
    expect(secondPayload.payload.overallVerdict).toBe("approved");
    expect(thirdPayload.payload.overallVerdict).toBe("approved");
  });

  it("tracks code-review call counts independently per handler instance", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();

    await handlerA(opts({ command: "codex", stdinData: "review this code change" }));
    const bFirst = await handlerB(opts({ command: "codex", stdinData: "review this code change" }));

    const bFirstPayload = extractPayload(bFirst.stdout) as {
      payload: { overallVerdict: string };
    };
    expect(bFirstPayload.payload.overallVerdict).toBe("changes_requested");
  });
});

describe("createMockProcessHandler unknown command", () => {
  it("returns a failure payload with stage 'planner' when the command is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "cursor-agent", stdinData: "anything" }));
    const payload = extractPayload(result.stdout);
    expect(payload.success).toBe(false);
    expect(payload.stage).toBe("planner");
    expect(payload.payload).toEqual({});
  });
});
