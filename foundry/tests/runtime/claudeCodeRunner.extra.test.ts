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

describe("ClaudeCodeRunner.buildArgs() — system prompt flag", () => {
  it("includes --system-prompt when input.systemPrompt is provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok text" }),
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
        prompt: "hello",
        systemPrompt: "You are a helpful planner.",
        workingDirectory: "/tmp",
        timeoutMs: 1000,
      },
      "chat",
    );

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    const idx = args.indexOf("--system-prompt");
    expect(idx).toBeGreaterThanOrEqual(0);
    expect(args[idx + 1]).toBe("You are a helpful planner.");
  });

  it("omits --system-prompt entirely when input.systemPrompt is not provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok text" }),
      stderr: "",
      exitCode: 0,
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

    await runner.chatRun({ prompt: "hello", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).not.toContain("--system-prompt");
  });
});

describe("ClaudeCodeRunner.unwrapClaudeEnvelope() — NDJSON stream format fallback", () => {
  it("scans NDJSON lines from the end and extracts the last type=result line's text", async () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "assistant", text: "thinking..." }),
      JSON.stringify({ type: "result", result: "final NDJSON answer", is_error: false }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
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

    const out = await runner.chatRun(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(out.text).toBe("final NDJSON answer");
  });

  it("skips malformed/non-JSON lines while scanning NDJSON and still finds the result line", async () => {
    const ndjson = [
      "not even json {{{",
      JSON.stringify({ type: "result", result: "recovered after garbage line" }),
      "trailing garbage ]]]",
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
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

    const out = await runner.chatRun(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(out.text).toBe("recovered after garbage line");
  });

  it("reports isApiError true from the matched NDJSON result line", async () => {
    const ndjson = [
      JSON.stringify({ type: "system", subtype: "init" }),
      JSON.stringify({ type: "result", result: "upstream failed", is_error: true }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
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
      runner.chatRun({ prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat"),
    ).rejects.toThrow(/Claude CLI API error/);

    const [logFields] = logger.error.mock.calls[0]!;
    expect(logFields).toMatchObject({ upstreamApiError: true });
  });

  it("falls back to the raw stdout text (isApiError=false) when neither JSON envelope nor NDJSON result line is found", async () => {
    const rawGarbage = "totally unstructured plain text output\nwith multiple lines\nand no json anywhere";

    const processRunner = makeMockProcessRunner({
      stdout: rawGarbage,
      stderr: "",
      exitCode: 0,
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

    const out = await runner.chatRun(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(out.text).toBe(rawGarbage);
  });

  it("falls back to raw stdout for run() too, parsed via the structured-output schema when embedded", async () => {
    const ndjson = [
      JSON.stringify({ type: "system" }),
      JSON.stringify({
        type: "result",
        result:
          "BEGIN_STRUCTURED_OUTPUT\n" +
          JSON.stringify({ success: true, stage: "planner", payload: { value: "ndjson-ok" } }) +
          "\nEND_STRUCTURED_OUTPUT",
      }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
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

    const out = await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(out.parsed.payload.value).toBe("ndjson-ok");
    expect(out.success).toBe(true);
  });

  it("skips blank lines while scanning NDJSON from the end and still finds the result line", async () => {
    // Trailing blank lines (e.g. a final newline, or blank separators the CLI
    // emits) must come AFTER the result line here: the scan runs from the end
    // backwards, so blanks placed before the match would never be reached.
    const ndjson = [
      JSON.stringify({ type: "system" }),
      JSON.stringify({ type: "result", result: "found despite blank lines" }),
      "",
      "",
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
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

    const out = await runner.chatRun(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    expect(out.text).toBe("found despite blank lines");
  });
});

describe("ClaudeCodeRunner — process context propagation", () => {
  const successEnvelope = JSON.stringify({ type: "result", result: "ok", is_error: false });

  it("run() passes a context object with runId/stage/runtime when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({
        type: "result",
        result:
          "BEGIN_STRUCTURED_OUTPUT\n" +
          JSON.stringify({ success: true, stage: "planner", payload: { value: "ok" } }) +
          "\nEND_STRUCTURED_OUTPUT",
      }),
      stderr: "",
      exitCode: 0,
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

    await runner.run(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-1" },
      "planner",
      echoSchema,
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as {
      context?: { runId: string; stage: string; runtime: string };
    };
    expect(context).toEqual({ runId: "run-1", stage: "planner", runtime: "claude-code" });
  });

  it("chatRun() passes a context object with runId/stage/runtime when input.runId is set", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: successEnvelope,
      stderr: "",
      exitCode: 0,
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

    await runner.chatRun(
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-2" },
      "chat",
    );

    const { context } = processRunner.execute.mock.calls[0]![0] as {
      context?: { runId: string; stage: string; runtime: string };
    };
    expect(context).toEqual({ runId: "run-2", stage: "chat", runtime: "claude-code" });
  });
});
