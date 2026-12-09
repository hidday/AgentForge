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

describe("ClaudeCodeRunner.buildArgs — systemPrompt flag", () => {
  it("appends --system-prompt when input.systemPrompt is provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    await runner.chatRun(
      { prompt: "hi", systemPrompt: "You are a helpful planner.", workingDirectory: "/tmp", timeoutMs: 1000 },
      "chat",
    );

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).toContain("--system-prompt");
    expect(args).toContain("You are a helpful planner.");
  });

  it("omits --system-prompt entirely when none is provided", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: JSON.stringify({ type: "result", result: "ok" }),
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    const { args } = processRunner.execute.mock.calls[0]![0] as { args: string[] };
    expect(args).not.toContain("--system-prompt");
  });
});

describe("ClaudeCodeRunner.unwrapClaudeEnvelope — NDJSON stream format", () => {
  it("extracts the last NDJSON line with type 'result' when stdout is not single-JSON", async () => {
    const ndjson = [
      JSON.stringify({ type: "thinking", text: "step 1" }),
      JSON.stringify({ type: "tool_use", name: "Read" }),
      JSON.stringify({ type: "result", result: "Final answer from stream", is_error: false }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    const out = await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    expect(out.text).toBe("Final answer from stream");
  });

  it("skips blank and malformed lines while scanning NDJSON from the end", async () => {
    const ndjson = [
      JSON.stringify({ type: "result", result: "Earlier, should be skipped" }),
      "",
      "not valid json {{{",
      JSON.stringify({ type: "thinking", text: "no result field here" }),
    ].join("\n");

    const processRunner = makeMockProcessRunner({
      stdout: ndjson,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    const out = await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    // No trailing line has a `result` field, so the scan falls through to the
    // first (and only matching) line found while walking backward.
    expect(out.text).toBe("Earlier, should be skipped");
  });

  it("falls back to raw output (isApiError: false) when nothing is valid JSON at all", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: "plain text, not json, no structured output here",
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    const out = await runner.chatRun({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "chat");

    expect(out.text).toBe("plain text, not json, no structured output here");
  });

  it("parses raw plain text via run() too, using the fallback envelope path", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: `BEGIN_STRUCTURED_OUTPUT\n${JSON.stringify({
        success: true,
        stage: "planner",
        payload: { value: "ok" },
      })}\nEND_STRUCTURED_OUTPUT`,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const logger = makeMockLogger();
    const runner = new ClaudeCodeRunner(processRunner as never, "claude", [], "model", logger as never);

    const out = await runner.run({ prompt: "hi", workingDirectory: "/tmp", timeoutMs: 1000 }, "planner", echoSchema);

    expect(out.parsed.payload.value).toBe("ok");
  });
});
