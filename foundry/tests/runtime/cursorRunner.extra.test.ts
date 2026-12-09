import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { CursorRunner } from "../../src/runtime/cursorRunner.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockProcessRunner(result: ProcessResult) {
  return { execute: vi.fn().mockResolvedValue(result) };
}

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

const echoSchema = z.object({
  success: z.boolean(),
  stage: z.literal("planner"),
  payload: z.object({ value: z.string() }),
});

describe("CursorRunner.buildStdinPayload — systemPrompt prefixing", () => {
  it("prepends the system prompt separated by a divider when provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT\n${JSON.stringify({ success: true, stage: "planner", payload: { value: "ok" } })}\nEND_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CursorRunner(processRunner as never, "cursor", [], "model", logger as never);

    await runner.run(
      { prompt: "Do the task", systemPrompt: "You are the planner.", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    const { stdinData } = processRunner.execute.mock.calls[0]![0] as { stdinData: string };
    expect(stdinData).toBe("You are the planner.\n\n---\n\nDo the task");
  });

  it("passes the prompt unchanged when no systemPrompt is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT\n${JSON.stringify({ success: true, stage: "planner", payload: { value: "ok" } })}\nEND_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CursorRunner(processRunner as never, "cursor", [], "model", logger as never);

    await runner.run({ prompt: "Do the task", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    const { stdinData } = processRunner.execute.mock.calls[0]![0] as { stdinData: string };
    expect(stdinData).toBe("Do the task");
  });
});

describe("CursorRunner — long error output truncation", () => {
  it("truncates a long stderr tail to the ellipsis-prefixed snippet in the error log", async () => {
    const longStderr = "E".repeat(700) + "[STDERR_TAIL]";
    const processRunner = makeMockProcessRunner({
      stdout: "panic: model unavailable",
      stderr: longStderr,
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CursorRunner(processRunner as never, "cursor", [], "model", logger as never);

    await expect(
      runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema),
    ).rejects.toThrow();

    const [logFields] = logger.error.mock.calls[0]!;
    expect(logFields.stderr.startsWith("…")).toBe(true);
    expect(logFields.stderr).toContain("[STDERR_TAIL]");
    expect(logFields.stderr.length).toBeLessThanOrEqual(501);
  });
});
