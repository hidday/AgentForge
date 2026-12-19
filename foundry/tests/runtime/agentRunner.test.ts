import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import type { AgentRuntime } from "../../src/domain/types.js";

vi.mock("../../src/config/env.js", () => ({
  env: {
    CLAUDE_CODE_MODEL: "claude-fable-5",
    CLAUDE_CODE_MODEL_RESEARCH: "claude-opus-4-8",
    CODEX_MODEL: "gpt-5.6-sol",
  },
}));

const { AgentRunner } = await import("../../src/runtime/agentRunner.js");

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeRunnerStub(returnValue: unknown) {
  return { run: vi.fn().mockResolvedValue(returnValue) };
}

const schema = z.object({ success: z.boolean() });

describe("AgentRunner.run() — routing by runtime", () => {
  let claudeCodeRunner: ReturnType<typeof makeRunnerStub>;
  let codexRunner: ReturnType<typeof makeRunnerStub>;
  let cursorRunner: ReturnType<typeof makeRunnerStub>;
  let logger: ReturnType<typeof makeMockLogger>;

  beforeEach(() => {
    claudeCodeRunner = makeRunnerStub({ raw: "claude-out" });
    codexRunner = makeRunnerStub({ raw: "codex-out" });
    cursorRunner = makeRunnerStub({ raw: "cursor-out" });
    logger = makeMockLogger();
  });

  it("routes claude-code to the ClaudeCodeRunner and resolves the model from the lead tier", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run(
      "claude-code",
      { prompt: "do it", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      schema,
    );

    expect(result).toEqual({ raw: "claude-out" });
    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    const [input, stage, passedSchema] = claudeCodeRunner.run.mock.calls[0]!;
    expect(input).toMatchObject({ prompt: "do it", model: "claude-fable-5" });
    expect(stage).toBe("planner");
    expect(passedSchema).toBe(schema);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes codex to the CodexRunner and resolves the model from the review tier", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run(
      "codex",
      { prompt: "review it", workingDirectory: "/tmp", timeoutMs: 1000 },
      "plan-reviewer",
      schema,
    );

    expect(result).toEqual({ raw: "codex-out" });
    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    const [input] = codexRunner.run.mock.calls[0]!;
    expect(input).toMatchObject({ model: "gpt-5.6-sol" });
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor to the CursorRunner", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run(
      "cursor",
      { prompt: "cursor it", workingDirectory: "/tmp", timeoutMs: 1000 },
      "executor",
      schema,
    );

    expect(result).toEqual({ raw: "cursor-out" });
    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("uses the caller-supplied model instead of resolving one from the stage tier", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, model: "custom-model" },
      "planner",
      schema,
    );

    const [input] = claudeCodeRunner.run.mock.calls[0]!;
    expect(input.model).toBe("custom-model");
  });

  it("logs the routing decision", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      schema,
    );

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner", model: "claude-fable-5" }),
      "Routing agent execution",
    );
  });

  it("throws a clear error for an unknown/invalid runtime", async () => {
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await expect(
      runner.run(
        "not-a-real-runtime" as unknown as AgentRuntime,
        { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
        "planner",
        schema,
      ),
    ).rejects.toThrow("Unknown runtime: not-a-real-runtime");

    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });
});
