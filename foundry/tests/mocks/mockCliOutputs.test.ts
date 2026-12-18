import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function opts(overrides: Partial<ProcessSpawnOptions>): ProcessSpawnOptions {
  return {
    command: "claude",
    args: [],
    cwd: "/tmp",
    timeoutMs: 60_000,
    ...overrides,
  };
}

function extractPayload(stdout: string): { stage: string; payload: Record<string, unknown> } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  return JSON.parse(stdout.slice(start, end)) as { stage: string; payload: Record<string, unknown> };
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed ProcessResult shape", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "planner" }));
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("");
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
  });

  it("routes claude + answer-researcher stdin to the answer-researcher stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "You are the answer-researcher agent." }),
    );
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("routes claude + 'open questions to research' stdin to the answer-researcher stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "claude", stdinData: "Here are the Open Questions To Research." }),
    );
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("routes claude + plan-revision stdin to the plan-reviser stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "You are the lead engineer." }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("routes claude + planner stdin to the planner stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      opts({ command: "/usr/local/bin/claude", stdinData: "Write an implementation plan." }),
    );
    expect(extractPayload(result.stdout).stage).toBe("planner");
  });

  it("routes claude + remediation stdin to the remediation stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "Please remediate the findings." }));
    expect(extractPayload(result.stdout).stage).toBe("remediation");
  });

  it("falls back to the executor stage for claude with no recognized stdin content", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude", stdinData: "Implement the change." }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("routes codex + plan-review stdin to the plan-reviewer stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "codex", stdinData: "The plan under review is..." }));
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("returns changes_requested on the first codex code-review call and approved on the second", async () => {
    const handler = createMockProcessHandler();
    const first = await handler(opts({ command: "codex", stdinData: "Review this diff." }));
    const second = await handler(opts({ command: "codex", stdinData: "Review this diff." }));

    const firstPayload = extractPayload(first.stdout).payload as { overallVerdict: string };
    const secondPayload = extractPayload(second.stdout).payload as { overallVerdict: string };
    expect(firstPayload.overallVerdict).toBe("changes_requested");
    expect(secondPayload.overallVerdict).toBe("approved");
  });

  it("returns a failure payload for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "unknown-tool", stdinData: "anything" }));
    const { payload } = extractPayload(result.stdout) as unknown as { payload: Record<string, unknown> };
    expect(result.stdout).toContain('"success": false');
    expect(payload).toEqual({});
  });

  it("treats missing stdinData as empty input rather than throwing", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(opts({ command: "claude" }));
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("keeps call-count state independent across two separate handler instances", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();
    await handlerA(opts({ command: "codex", stdinData: "Review this diff." }));
    const secondOnFreshHandler = await handlerB(opts({ command: "codex", stdinData: "Review this diff." }));
    const payload = extractPayload(secondOnFreshHandler.stdout).payload as { overallVerdict: string };
    expect(payload.overallVerdict).toBe("changes_requested");
  });
});
