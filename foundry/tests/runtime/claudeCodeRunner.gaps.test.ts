import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { ClaudeCodeRunner } from "../../src/runtime/claudeCodeRunner.js";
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

const validStructuredOutput = `Some preamble text.

BEGIN_STRUCTURED_OUTPUT
{"success":true,"stage":"planner","payload":{"value":"ok"}}
END_STRUCTURED_OUTPUT
`;

describe("ClaudeCodeRunner — NDJSON stream envelope parsing", () => {
  it("scans NDJSON lines from the end and unwraps the last {type: result} line", async () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "assistant", message: { content: [] } }),
      "", // blank line should be skipped
      "not json at all", // malformed line should be skipped
      JSON.stringify({ type: "result", result: validStructuredOutput, is_error: false }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "claude-opus-4-8", logger as never);

    const out = await runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    expect(out.parsed.payload.value).toBe("ok");
  });

  it("falls back to raw output when neither single-JSON nor NDJSON parsing finds a result", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: "completely unparseable garbage\nmore garbage",
      stderr: "",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "claude-opus-4-8", logger as never);

    await expect(
      runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema),
    ).rejects.toThrow();
    expect(logger.error).toHaveBeenCalled();
  });
});

describe("ClaudeCodeRunner — buildArgs systemPrompt", () => {
  it("passes --system-prompt to the subprocess when input.systemPrompt is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "claude-opus-4-8", logger as never);

    await runner.run(
      { prompt: "x", systemPrompt: "Be concise.", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    const call = processRunner.execute.mock.calls[0][0] as { args: string[] };
    const idx = call.args.indexOf("--system-prompt");
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(call.args[idx + 1]).toBe("Be concise.");
  });
});
