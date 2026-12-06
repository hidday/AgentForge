import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { ClaudeCodeRunner } from "../../src/runtime/claudeCodeRunner.js";
import type { ProcessResult } from "../../src/runtime/runnerTypes.js";

// Covers the branches left untested by tests/runtime/claudeCodeRunner.test.ts:
//   - buildArgs() pushing --system-prompt when input.systemPrompt is set
//   - unwrapClaudeEnvelope()'s NDJSON fallback path (single-JSON parse fails,
//     then scans lines from the end), including the blank-line skip, the
//     per-line JSON.parse catch/continue, a non-matching-but-valid JSON line,
//     a successful match with is_error true, and the final raw-fallback return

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

describe("ClaudeCodeRunner.buildArgs() — system prompt plumbing", () => {
  it("passes --system-prompt through to the subprocess when input.systemPrompt is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      ["--output-format", "json"],
      "claude-opus-4-8",
      logger as never,
    );

    await runner.chatRun(
      {
        prompt: "What's the plan?",
        systemPrompt: "You are a careful reviewer.",
        workingDirectory: "/tmp",
        timeoutMs: 1000,
      },
      "chat",
    );

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    const idx = args.indexOf("--system-prompt");
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(args[idx + 1]).toBe("You are a careful reviewer.");
  });

  it("omits --system-prompt entirely when input.systemPrompt is unset", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).not.toContain("--system-prompt");
  });
});

describe("ClaudeCodeRunner — process context plumbing (input.runId)", () => {
  it("run() passes a { runId, stage, runtime } context to the process runner when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT
{"success":true,"stage":"planner","payload":{"value":"ok"}}
END_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-123" },
      "planner",
      echoSchema,
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as { context: unknown };
    expect(context).toEqual({ runId: "run-123", stage: "planner", runtime: "claude-code" });
  });

  it("chatRun() passes a { runId, stage, runtime } context to the process runner when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    await runner.chatRun(
      { prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-456" },
      "chat",
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as { context: unknown };
    expect(context).toEqual({ runId: "run-456", stage: "chat", runtime: "claude-code" });
  });

  it("omits context (undefined) when input.runId is unset", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    const { context } = processRunner.execute.mock.calls[0]![0] as { context: unknown };
    expect(context).toBeUndefined();
  });
});

describe("ClaudeCodeRunner — unwrapClaudeEnvelope() NDJSON fallback path", () => {
  it("extracts text and is_error from the last matching NDJSON line, skipping blank and non-matching lines", async () => {
    // Not parseable as a single JSON document (multiple top-level values),
    // forcing the NDJSON line-scan path.
    const stdout = [
      "",
      "   ",
      JSON.stringify({ type: "progress", note: "thinking" }),
      JSON.stringify({ type: "result", result: "final answer text", is_error: true }),
      "",
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout,
      stderr: "",
      exitCode: 1,
      durationMs: 10,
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

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [logFields, logMessage] = logger.error.mock.calls[0]!;
    expect(logMessage).toBe("Claude Code CLI reported upstream API error");
    expect(logFields.upstreamApiError).toBe(true);
    expect(logFields.outputSnippet).toContain("final answer text");
  });

  it("skips lines that fail to parse as JSON and lines whose type is not 'result', continuing the scan", async () => {
    const stdout = [
      "not json at all, just chatter",
      JSON.stringify({ type: "other", result: "should be ignored, wrong type" }),
      JSON.stringify({ type: "result", result: "the real final result" }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    const result = await runner.chatRun(
      { prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(result.text).toBe("the real final result");
  });

  it("falls back to the raw output when nothing parses as JSON at all (single doc or NDJSON)", async () => {
    const stdout = ["totally unparsable line one", "also not json, line two"].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      [],
      "claude-opus-4-8",
      makeMockLogger() as never,
    );

    const result = await runner.chatRun(
      { prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(result.text).toBe(stdout);
  });
});
