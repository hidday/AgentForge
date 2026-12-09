import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { ClaudeCodeRunner } from "../../src/runtime/claudeCodeRunner.js";
import { CodexRunner } from "../../src/runtime/codexRunner.js";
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

const validStructuredOutput = `Preamble.

BEGIN_STRUCTURED_OUTPUT
{"success":true,"stage":"planner","payload":{"value":"ok"}}
END_STRUCTURED_OUTPUT
`;

describe("Runner.run() omits the process context when input.runId is absent", () => {
  it("ClaudeCodeRunner passes context: undefined when no runId is given", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: validStructuredOutput,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      ["--print"],
      "claude-fable-5",
      makeMockLogger() as never,
    );

    await runner.run(
      { prompt: "p", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ context: undefined }),
    );
  });

  it("CodexRunner passes context: undefined when no runId is given", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: validStructuredOutput,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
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
      { prompt: "p", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ context: undefined }),
    );
  });

  it("CursorRunner passes context: undefined when no runId is given", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: validStructuredOutput,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new CursorRunner(
      processRunner as never,
      "agent",
      ["--print"],
      "claude-4.7-opus",
      makeMockLogger() as never,
    );

    await runner.run(
      { prompt: "p", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      echoSchema,
    );

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({ context: undefined }),
    );
  });

  it("ClaudeCodeRunner includes the runId-based context when runId is present (second call site)", async () => {
    const processRunner = makeMockProcessRunner({
      stdout: validStructuredOutput,
      stderr: "",
      exitCode: 0,
      durationMs: 10,
      timedOut: false,
    });
    const runner = new ClaudeCodeRunner(
      processRunner as never,
      "claude",
      ["--print"],
      "claude-fable-5",
      makeMockLogger() as never,
    );

    await runner.run(
      { prompt: "p", workingDirectory: "/tmp", timeoutMs: 1000, runId: "run-7" },
      "planner",
      echoSchema,
    );

    expect(processRunner.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        context: { runId: "run-7", stage: "planner", runtime: "claude-code" },
      }),
    );
  });
});

describe("OutputParser.parseJson - non-Error thrown value", () => {
  it("falls back to String(err) when JSON.parse throws a non-Error value", async () => {
    const { OutputParser } = await import("../../src/runtime/outputParser.js");
    const parser = new OutputParser();
    const originalParse = JSON.parse;
    JSON.parse = () => {
      // eslint-disable-next-line @typescript-eslint/no-throw-literal
      throw "not an Error instance";
    };
    try {
      expect(() => parser.parseJson("{}")).toThrowError(/Failed to parse JSON: not an Error instance/);
    } finally {
      JSON.parse = originalParse;
    }
  });
});
