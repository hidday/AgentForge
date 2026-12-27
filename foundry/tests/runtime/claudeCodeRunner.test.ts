import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { ClaudeCodeRunner } from "../../src/runtime/claudeCodeRunner.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

function makeMockProcessRunner(result: ProcessResult) {
  return {
    execute: vi.fn().mockResolvedValue(result),
  };
}

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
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

describe("ClaudeCodeRunner.run() error reporting", () => {
  it("logs upstreamApiError=true with the unwrapped result text when CLI returns is_error envelope", async () => {
    // Reproduces the real-world failure mode we hit on plan-reviser:
    //   exitCode 1, empty stderr, stdout = JSON envelope where is_error: true
    //   and `result` is "API Error: Stream idle timeout - partial response received".
    // Without the fix, the only log line was "non-zero exit code with no
    // structured output" with stderr: "" — leaving no hint of the real cause.
    const apiErrorEnvelope = JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: true,
      result: "API Error: Stream idle timeout - partial response received",
    });

    const processRunner = makeMockProcessRunner({
      stdout: apiErrorEnvelope,
      stderr: "",
      exitCode: 1,
      durationMs: 244_664,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.run(
        { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
        "plan-reviser",
        echoSchema,
      ),
    ).rejects.toThrow();

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [logFields, logMessage] = logger.error.mock.calls[0]!;
    expect(logMessage).toBe("Claude Code CLI reported upstream API error");
    expect(logFields).toMatchObject({
      stage: "plan-reviser",
      exitCode: 1,
      stderr: "",
      upstreamApiError: true,
    });
    expect(logFields.outputSnippet).toContain(
      "API Error: Stream idle timeout - partial response received",
    );
  });

  it("logs the generic error with outputSnippet when exit is non-zero but envelope is_error is absent/false", async () => {
    const benignEnvelope = JSON.stringify({
      type: "result",
      result: "Model produced no structured output, just chatty text.",
    });

    const processRunner = makeMockProcessRunner({
      stdout: benignEnvelope,
      stderr: "warning: deprecated flag",
      exitCode: 2,
      durationMs: 100,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.run(
        { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
        "planner",
        echoSchema,
      ),
    ).rejects.toThrow();

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [logFields, logMessage] = logger.error.mock.calls[0]!;
    expect(logMessage).toBe(
      "Claude Code CLI returned non-zero exit code with no structured output",
    );
    expect(logFields).toMatchObject({
      stage: "planner",
      exitCode: 2,
      stderr: "warning: deprecated flag",
    });
    expect(logFields.outputSnippet).toContain("Model produced no structured output");
    expect(logFields.upstreamApiError).toBeUndefined();
  });

  it("truncates very long stderr and outputSnippet to a tail with an ellipsis prefix", async () => {
    const longResult = "X".repeat(900) + "[TAIL_MARKER]";
    const longStderr = "A".repeat(700) + "[STDERR_TAIL]";
    const envelope = JSON.stringify({ type: "result", result: longResult });

    const processRunner = makeMockProcessRunner({
      stdout: envelope,
      stderr: longStderr,
      exitCode: 1,
      durationMs: 100,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.run(
        { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
        "planner",
        echoSchema,
      ),
    ).rejects.toThrow();

    const [logFields] = logger.error.mock.calls[0]!;
    // Snippet starts with the ellipsis sentinel, ends with the actual tail.
    expect(logFields.outputSnippet.startsWith("…")).toBe(true);
    expect(logFields.outputSnippet).toContain("[TAIL_MARKER]");
    expect(logFields.outputSnippet.length).toBeLessThanOrEqual(501);
    expect(logFields.stderr.startsWith("…")).toBe(true);
    expect(logFields.stderr).toContain("[STDERR_TAIL]");
    expect(logFields.stderr.length).toBeLessThanOrEqual(501);
  });

  it("does not log an error when exitCode is 0 and structured output is present", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    const out = await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(out.success).toBe(true);
    expect(out.parsed.payload.value).toBe("ok");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("does not log an error when exitCode is non-zero but a structured output block is recoverable", async () => {
    // A common pattern: model produced a valid structured block but the CLI
    // exited non-zero for unrelated reasons (post-write hook, etc.).
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    const out = await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(out.parsed.payload.value).toBe("ok");
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe("ClaudeCodeRunner.run() — arg building and NDJSON envelope parsing", () => {
  it("passes --system-prompt when input.systemPrompt is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.run(
      {
        prompt: "x",
        systemPrompt: "You are a careful planner.",
        workingDirectory: "/tmp",
        timeoutMs: 1000,
      },
      "planner",
      echoSchema,
    );

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).toContain("--system-prompt");
    expect(args[args.indexOf("--system-prompt") + 1]).toBe("You are a careful planner.");
  });

  it("omits --system-prompt entirely when input.systemPrompt is unset", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).not.toContain("--system-prompt");
  });

  it("passes a context object with runId/stage/runtime when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-abc" },
      "planner",
      echoSchema,
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as {
      context?: { runId: string; stage: string; runtime: string };
    };
    expect(context).toEqual({ runId: "run-abc", stage: "planner", runtime: "claude-code" });
  });

  it("omits the context object when input.runId is unset", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: validStructuredOutput }),
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    const { context } = processRunner.execute.mock.calls[0]![0] as { context?: unknown };
    expect(context).toBeUndefined();
  });

  it("parses an NDJSON stream, taking the result from the last matching 'result' line", async () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "assistant", text: "thinking..." }),
      "not json at all",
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
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    const out = await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(out.parsed.payload.value).toBe("ok");
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("surfaces isApiError:true from an NDJSON 'result' line on non-zero exit", async () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({
        type: "result",
        result: "API Error: overloaded",
        is_error: true,
      }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema),
    ).rejects.toThrow();

    const [logFields, logMessage] = logger.error.mock.calls[0]!;
    expect(logMessage).toBe("Claude Code CLI reported upstream API error");
    expect(logFields.upstreamApiError).toBe(true);
    expect(logFields.outputSnippet).toContain("API Error: overloaded");
  });

  it("falls back to the raw stdout and isApiError:false when neither JSON envelope nor NDJSON 'result' line is found", async () => {
    const raw = "complete garbage, not json, no result line\nmore garbage";

    const processRunner = makeMockProcessRunner({
      stdout: raw,
      stderr: "",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.run({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema),
    ).rejects.toThrow();

    const [logFields, logMessage] = logger.error.mock.calls[0]!;
    expect(logMessage).toBe(
      "Claude Code CLI returned non-zero exit code with no structured output",
    );
    expect(logFields.upstreamApiError).toBeUndefined();
    expect(logFields.outputSnippet).toContain("complete garbage");
  });

  it("skips blank lines while scanning NDJSON from the end", async () => {
    // A leading non-JSON/system line makes the whole payload invalid as a
    // single JSON envelope (trailing-whitespace-only content would otherwise
    // let JSON.parse succeed on the fast path and skip the NDJSON scan
    // entirely), forcing the line-by-line scan to actually run and skip
    // the blank/whitespace-only lines before it.
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      "",
      "   ",
      JSON.stringify({ type: "result", result: validStructuredOutput, is_error: false }),
      "",
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    const out = await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(out.parsed.payload.value).toBe("ok");
  });
});

describe("ClaudeCodeRunner.chatRun() — arg filtering and error surfacing", () => {
  const successEnvelope = JSON.stringify({
    type: "result",
    is_error: false,
    result: "The current plan looks good.",
  });

  const errorEnvelope = JSON.stringify({
    type: "result",
    is_error: true,
    result: "API Error: Stream idle timeout",
  });

  it("never passes --dangerously-skip-permissions to the subprocess even if present in baseArgs", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: successEnvelope,
      stderr: "",
      exitCode: 0,
      durationMs: 100,
      timedOut: false,
    });
    const logger = makeMockLogger();

    // Intentionally inject the dangerous flag into baseArgs to verify it is stripped.
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      ["--output-format", "json", "--dangerously-skip-permissions"],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.chatRun(
      { prompt: "What's the plan?", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(processRunner.execute).toHaveBeenCalledOnce();
    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).not.toContain("--dangerously-skip-permissions");
    // Other args are preserved
    expect(args).toContain("--output-format");
    expect(args).toContain("json");
  });

  it("strips --dangerously-skip-permissions even when it appears multiple times in baseArgs", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: successEnvelope,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();

    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      ["--dangerously-skip-permissions", "--verbose", "--dangerously-skip-permissions"],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.chatRun(
      { prompt: "Hello", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args.filter((a) => a === "--dangerously-skip-permissions")).toHaveLength(0);
  });

  it("returns { text, durationMs } on success", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: successEnvelope,
      stderr: "",
      exitCode: 0,
      durationMs: 123,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    const result = await runner.chatRun(
      { prompt: "Hello", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(result.text).toBe("The current plan looks good.");
    expect(result.durationMs).toBe(123);
  });

  it("passes a context object with runId/stage/runtime when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: successEnvelope,
      stderr: "",
      exitCode: 0,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.chatRun(
      { prompt: "Hello", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-chat-1" },
      "chat",
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as {
      context?: { runId: string; stage: string; runtime: string };
    };
    expect(context).toEqual({ runId: "run-chat-1", stage: "chat", runtime: "claude-code" });
  });

  it("throws and logs when CLI exits non-zero", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "Something went wrong", is_error: false }),
      stderr: "signal: killed",
      exitCode: 1,
      durationMs: 50,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.chatRun({ prompt: "Hello", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat"),
    ).rejects.toThrow(/Claude CLI exited with code 1/);

    expect(logger.error).toHaveBeenCalledOnce();
  });

  it("throws and logs when CLI reports is_error: true in the envelope", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: errorEnvelope,
      stderr: "",
      exitCode: 0,
      durationMs: 200,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      logger as never,
    );

    await expect(
      runner.chatRun({ prompt: "Hello", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat"),
    ).rejects.toThrow(/Claude CLI API error/);

    expect(logger.error).toHaveBeenCalledOnce();
    const [logFields] = logger.error.mock.calls[0]!;
    expect(logFields).toMatchObject({ upstreamApiError: true });
  });
});
