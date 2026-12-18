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

const structuredStdout = `chatter
BEGIN_STRUCTURED_OUTPUT
{"success":true,"stage":"planner","payload":{"value":"ok"}}
END_STRUCTURED_OUTPUT`;

describe("CodexRunner — buildArgs without a leading 'exec' subcommand", () => {
  it("prepends --model flags directly when baseArgs doesn't start with 'exec'", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: structuredStdout,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const runner = new CodexRunner(processRunner as never, "codex", ["-"], "gpt-5.6-sol", makeMockLogger() as never);

    await runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ args: ["--model", "gpt-5.6-sol", "-"] }),
    );
  });
});

describe("CodexRunner — buildStdinPayload with systemPrompt", () => {
  it("prepends the system prompt to stdin, separated by a divider", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: structuredStdout,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const runner = new CodexRunner(
      processRunner as never,
      "codex",
      ["exec", "-"],
      "gpt-5.6-sol",
      makeMockLogger() as never,
    );

    await runner.run(
      { prompt: "do the task", systemPrompt: "You are concise.", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    const call = processRunner.execute.mock.calls[0][0] as { stdinData: string };
    expect(call.stdinData).toBe("You are concise.\n\n---\n\ndo the task");
  });
});
