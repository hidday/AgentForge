import { describe, it, expect } from "vitest";
import { createMockProcessHandler } from "../../src/mocks/mockCliOutputs.js";
import { STRUCTURED_OUTPUT_BEGIN, STRUCTURED_OUTPUT_END } from "../../src/schemas/cliProtocol.js";
import type { ProcessSpawnOptions } from "../../src/runtime/runnerTypes.js";

function makeOptions(overrides: Partial<ProcessSpawnOptions> = {}): ProcessSpawnOptions {
  return { command: "claude", args: [], cwd: "/tmp", timeoutMs: 1000, ...overrides };
}

function stageOf(stdout: string): string {
  const begin = stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length;
  const end = stdout.indexOf(STRUCTURED_OUTPUT_END);
  const json = JSON.parse(stdout.slice(begin, end).trim());
  return json.stage;
}

describe("createMockProcessHandler", () => {
  it("returns a well-formed ProcessResult shape", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions());

    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
    expect(result.stderr).toBe("");
    expect(result.durationMs).toBeGreaterThanOrEqual(1500);
    expect(result.stdout).toContain(STRUCTURED_OUTPUT_BEGIN);
  });

  it("routes claude stdin mentioning the answer-researcher to the answer-researcher mock output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "You are the answer-researcher agent." }));
    expect(stageOf(result.stdout)).toBe("answer-researcher");
  });

  it("routes claude stdin mentioning 'open questions to research' to the answer-researcher output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "Here are open questions to research." }));
    expect(stageOf(result.stdout)).toBe("answer-researcher");
  });

  it("routes claude stdin mentioning plan revision to the plan-reviser mock output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "You must perform a plan revision now." }));
    expect(stageOf(result.stdout)).toBe("plan-reviser");
  });

  it("routes claude stdin mentioning the planner to the planner mock output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "Produce an implementation plan for this issue." }));
    expect(stageOf(result.stdout)).toBe("planner");
  });

  it("routes claude stdin mentioning remediation to the remediation mock output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "Please remediate the review findings." }));
    expect(stageOf(result.stdout)).toBe("remediation");
  });

  it("falls back to the executor mock output for claude stdin matching no other pattern", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ stdinData: "Implement the feature described above." }));
    expect(stageOf(result.stdout)).toBe("executor");
  });

  it("matches the command by a 'claude'-ending path, not just the literal string", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      makeOptions({ command: "/usr/local/bin/claude", stdinData: "Produce an implementation plan." }),
    );
    expect(stageOf(result.stdout)).toBe("planner");
  });

  it("routes codex stdin mentioning plan review to the plan-reviewer mock output", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(
      makeOptions({ command: "codex", stdinData: "Perform a plan review of the following plan." }),
    );
    expect(stageOf(result.stdout)).toBe("plan-reviewer");
  });

  it("on codex code review, returns changes_requested on the first call and approved on the second (stateful per handler)", async () => {
    const handler = createMockProcessHandler();

    const first = await handler(makeOptions({ command: "codex", stdinData: "Review this PR diff." }));
    const second = await handler(makeOptions({ command: "codex", stdinData: "Review this PR diff." }));

    const firstBody = JSON.parse(
      first.stdout.slice(
        first.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        first.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    const secondBody = JSON.parse(
      second.stdout.slice(
        second.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        second.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );

    expect(firstBody.payload.overallVerdict).toBe("changes_requested");
    expect(secondBody.payload.overallVerdict).toBe("approved");
  });

  it("each handler instance has independent call-count state", async () => {
    const handlerA = createMockProcessHandler();
    const handlerB = createMockProcessHandler();

    await handlerA(makeOptions({ command: "codex", stdinData: "Review this PR diff." }));
    const firstOnB = await handlerB(makeOptions({ command: "codex", stdinData: "Review this PR diff." }));

    const body = JSON.parse(
      firstOnB.stdout.slice(
        firstOnB.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        firstOnB.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(body.payload.overallVerdict).toBe("changes_requested");
  });

  it("returns a failure payload for a command that is neither claude nor codex", async () => {
    const handler = createMockProcessHandler();
    const result = await handler(makeOptions({ command: "cursor-agent" }));

    const body = JSON.parse(
      result.stdout.slice(
        result.stdout.indexOf(STRUCTURED_OUTPUT_BEGIN) + STRUCTURED_OUTPUT_BEGIN.length,
        result.stdout.indexOf(STRUCTURED_OUTPUT_END),
      ),
    );
    expect(body.success).toBe(false);
  });
});
