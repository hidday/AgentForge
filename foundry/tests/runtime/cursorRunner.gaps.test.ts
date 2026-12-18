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

const structuredBlock = `BEGIN_STRUCTURED_OUTPUT
{"success":true,"stage":"planner","payload":{"value":"ok"}}
END_STRUCTURED_OUTPUT`;

describe("CursorRunner — buildStdinPayload with systemPrompt", () => {
  it("prepends the system prompt to stdin, separated by a divider", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: structuredBlock }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const runner = new CursorRunner(
      processRunner as never,
      "cursor",
      [],
      "claude-4.6-sonnet",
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

describe("CursorRunner — tailSnippet truncation", () => {
  it("truncates an error snippet longer than 500 chars to its tail, prefixed with an ellipsis", async () => {
    const longOutput = "x".repeat(600) + "THE_TAIL_MARKER";
    const processRunner = makeMockProcessRunner({
      stdout: longOutput,
      stderr: "",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new CursorRunner(processRunner as never, "cursor", [], "claude-4.6-sonnet", logger as never);

    await expect(
      runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema),
    ).rejects.toThrow();

    const [logFields] = logger.error.mock.calls[0]!;
    expect(logFields.outputSnippet as string).toContain("THE_TAIL_MARKER");
    expect(logFields.outputSnippet as string).toMatch(/^…/);
    expect((logFields.outputSnippet as string).length).toBeLessThan(longOutput.length);
  });
});
