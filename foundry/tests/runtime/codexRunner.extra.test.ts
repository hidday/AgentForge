import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { CodexRunner } from "../../src/runtime/codexRunner.js";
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

describe("CodexRunner.buildArgs — non-'exec' base args", () => {
  it("prepends --model flags (without special subcommand handling) when baseArgs[0] is not 'exec'", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT\n${JSON.stringify({ success: true, stage: "planner", payload: { value: "ok" } })}\nEND_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CodexRunner(processRunner as never, "codex", ["--flag-a", "--flag-b"], "gpt-5.6-sol", logger as never);

    await runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ args: ["--model", "gpt-5.6-sol", "--flag-a", "--flag-b"] }),
    );
  });
});

describe("CodexRunner.buildStdinPayload — systemPrompt prefixing", () => {
  it("prepends the system prompt separated by a divider when provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT\n${JSON.stringify({ success: true, stage: "planner", payload: { value: "ok" } })}\nEND_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CodexRunner(processRunner as never, "codex", ["exec", "-"], "gpt-5.6-sol", logger as never);

    await runner.run(
      { prompt: "Do the task", systemPrompt: "You are the executor.", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    const { stdinData } = processRunner.execute.mock.calls[0]![0] as { stdinData: string };
    expect(stdinData).toBe("You are the executor.\n\n---\n\nDo the task");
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
    const runner = new CodexRunner(processRunner as never, "codex", ["exec", "-"], "gpt-5.6-sol", logger as never);

    await runner.run({ prompt: "Do the task", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    const { stdinData } = processRunner.execute.mock.calls[0]![0] as { stdinData: string };
    expect(stdinData).toBe("Do the task");
  });
});
