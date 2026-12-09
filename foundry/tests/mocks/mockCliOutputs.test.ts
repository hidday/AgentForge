import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";

function extractPayload(stdout: string): { stage: string; success: boolean; payload: unknown } {
  const start = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  return JSON.parse(stdout.slice(start, end).trim());
}

describe("createMockProcessHandler", () => {
  it("returns the planner output for a claude call whose stdin mentions 'implementation plan'", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "claude",
      args: [],
      stdinData: "You are the planner. Produce an implementation plan.",
      cwd: "/tmp",
      timeoutMs: 1000,
    });
    expect(extractPayload(result.stdout).stage).toBe("planner");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("returns the answer-researcher output when stdin references open questions to research", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "/usr/local/bin/claude",
      args: [],
      stdinData: "Here are the open questions to research for this plan.",
      cwd: "/tmp",
      timeoutMs: 1000,
    });
    expect(extractPayload(result.stdout).stage).toBe("answer-researcher");
  });

  it("returns the plan-reviser output when stdin references plan revision", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "claude",
      stdinData: "You are the lead engineer performing a plan revision.",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    });
    expect(extractPayload(result.stdout).stage).toBe("plan-reviser");
  });

  it("returns the remediation output when stdin mentions remediation", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "claude",
      stdinData: "Please remediate the findings below.",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    });
    expect(extractPayload(result.stdout).stage).toBe("remediation");
  });

  it("defaults an unrecognized claude call to the executor output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "claude",
      stdinData: "something else entirely",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    });
    expect(extractPayload(result.stdout).stage).toBe("executor");
  });

  it("returns the plan-reviewer output for a codex call reviewing a plan", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "codex",
      stdinData: "The plan under review is attached.",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    });
    expect(extractPayload(result.stdout).stage).toBe("plan-reviewer");
  });

  it("alternates codex code-review results: changes_requested on the first call, approved thereafter", async () => {
    const handler = createMockProcessHandler();
    const opts = {
      command: "codex",
      stdinData: "Review this implementation diff.",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    };

    const first = await handler(opts);
    const second = await handler(opts);
    const third = await handler(opts);

    expect(extractPayload(first.stdout).payload).toMatchObject({ overallVerdict: "changes_requested" });
    expect(extractPayload(second.stdout).payload).toMatchObject({ overallVerdict: "approved" });
    expect(extractPayload(third.stdout).payload).toMatchObject({ overallVerdict: "approved" });
  });

  it("returns a failure payload for a command that is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();
    const result = await handler({
      command: "unknown-cli",
      stdinData: "anything",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    });
    const payload = extractPayload(result.stdout);
    expect(payload.success).toBe(false);
    expect(payload.stage).toBe("planner");
  });

  it("each handler instance tracks its own independent call counts", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();
    const codexReview = {
      command: "codex",
      stdinData: "Review this diff.",
      cwd: "/tmp",
      timeoutMs: 1000,
      args: [],
    };

    await handlerA(codexReview);
    const firstCallOnFreshHandlerB = await handlerB(codexReview);

    expect(extractPayload(firstCallOnFreshHandlerB.stdout).payload).toMatchObject({
      overallVerdict: "changes_requested",
    });
  });
});
