import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function extractPayload(stdout: string): { success: boolean; stage: string; payload: unknown } {
  const begin = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = stdout.slice(begin, end).trim();
  return JSON.parse(json) as { success: boolean; stage: string; payload: unknown };
}

function makeOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return { command: "claude", args: [], cwd: "/tmp", timeoutMs: 1000, ...overrides };
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed ProcessResult shape", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions());

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("");
    expect(typeof result.durationMs).toBe("number");
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
  });

  it("returns the planner output for claude with planner-like stdin", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      makeOptions({ command: "claude", stdinData: "You are generating an implementation plan." }),
    );

    const parsed = extractPayload(result.stdout);
    expect(parsed.stage).toBe("planner");
    expect(parsed.success).toBe(true);
  });

  it("returns the answer-researcher output when stdin mentions researching open questions", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      makeOptions({ command: "/usr/local/bin/claude", stdinData: "Open Questions To Research" }),
    );

    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("returns the plan-reviser output when stdin mentions plan revision", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "claude", stdinData: "Plan Revision needed" }));

    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("returns the remediation output when stdin mentions remediation", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "claude", stdinData: "Please remediate the findings" }));

    expect(extractPayload(result.stdout).stage).toBe("remediation");
  });

  it("falls back to the executor output for claude when stdin matches no other stage", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "claude", stdinData: "implement the feature" }));

    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("returns the plan-reviewer output for codex with plan-review stdin", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "codex", stdinData: "The plan under review is..." }));

    const parsed = extractPayload(result.stdout);
    expect(parsed.stage).toBe("plan-reviewer");
  });

  it("returns changes_requested on the first codex code-review call, then approved on the second", async () => {
    const handler = createMockProcessHandler();

    const first = await handler(makeOptions({ command: "codex", stdinData: "review this diff" }));
    const second = await handler(makeOptions({ command: "codex", stdinData: "review this diff" }));

    const firstPayload = extractPayload(first.stdout).payload as { overallVerdict: string };
    const secondPayload = extractPayload(second.stdout).payload as { overallVerdict: string };
    expect(firstPayload.overallVerdict).toBe("changes_requested");
    expect(secondPayload.overallVerdict).toBe("approved");
  });

  it("tracks codex call counts independently of plan-review calls", async () => {
    const handler = createMockProcessHandler();

    await handler(makeOptions({ command: "codex", stdinData: "plan review please" }));
    const codeReview1 = await handler(makeOptions({ command: "codex", stdinData: "review this diff" }));
    const codeReview2 = await handler(makeOptions({ command: "codex", stdinData: "review this diff" }));

    expect((extractPayload(codeReview1.stdout).payload as { overallVerdict: string }).overallVerdict).toBe(
      "changes_requested",
    );
    expect((extractPayload(codeReview2.stdout).payload as { overallVerdict: string }).overallVerdict).toBe(
      "approved",
    );
  });

  it("returns a failure envelope for an unrecognized command", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "some-other-cli" }));

    const parsed = extractPayload(result.stdout);
    expect(parsed.success).toBe(false);
    expect(parsed.stage).toBe("planner");
  });

  it("matches the codex command by exact name as well as by path suffix", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "/opt/bin/codex", stdinData: "review this diff" }));

    expect(extractPayload(result.stdout).stage).toBe("reviewer");
  });
});
