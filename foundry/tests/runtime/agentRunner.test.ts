import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentRuntime } from "../../src/domain/types.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

function makeRunners() {
  return {
    claudeCodeRunner: { run: vi.fn().mockResolvedValue({ raw: "claude", parsed: {}, success: true, stage: "planner", durationMs: 1 }) },
    codexRunner: { run: vi.fn().mockResolvedValue({ raw: "codex", parsed: {}, success: true, stage: "planner", durationMs: 2 }) },
    cursorRunner: { run: vi.fn().mockResolvedValue({ raw: "cursor", parsed: {}, success: true, stage: "planner", durationMs: 3 }) },
  };
}

const schema = z.object({});

const baseInput = {
  prompt: "do work",
  workingDirectory: "/tmp",
  timeoutMs: 1000,
  model: "explicit-model",
};

describe("AgentRunner.run()", () => {
  it("routes to claudeCodeRunner when runtime is 'claude-code'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("claude-code", baseInput, "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(result.raw).toBe("claude");

    const [routedInput, stage] = claudeCodeRunner.run.mock.calls[0] as [
      { model: string },
      string,
    ];
    expect(routedInput.model).toBe("explicit-model");
    expect(stage).toBe("planner");
  });

  it("routes to codexRunner when runtime is 'codex'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("codex", baseInput, "plan-reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(result.raw).toBe("codex");
  });

  it("routes to cursorRunner when runtime is 'cursor'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("cursor", baseInput, "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(result.raw).toBe("cursor");
  });

  it("throws on an unknown runtime (exhaustiveness-check branch)", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await expect(
      runner.run("totally-unknown-runtime" as AgentRuntime, baseInput, "planner", schema),
    ).rejects.toThrow("Unknown runtime: totally-unknown-runtime");

    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("falls back to resolveAgentModel(stage, env) when input.model is not set", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const inputWithoutModel = {
      prompt: "do work",
      workingDirectory: "/tmp",
      timeoutMs: 1000,
    };

    await runner.run("claude-code", inputWithoutModel, "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [{ model: string }];
    // "planner" is a lead-tier stage, resolved from env.CLAUDE_CODE_MODEL.
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model.length).toBeGreaterThan(0);
  });

  it("logs routing info with runtime, stage, and model", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = makeRunners();
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("claude-code", baseInput, "planner", schema);

    expect(logger.info).toHaveBeenCalledWith(
      { runtime: "claude-code", stage: "planner", model: "explicit-model" },
      "Routing agent execution",
    );
  });
});
