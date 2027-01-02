import { describe, it, expect, vi } from "vitest";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput, AgentOutput } from "../../src/runtime/runnerTypes.js";
import { z } from "zod";

const schema = z.object({ ok: z.boolean() });

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    prompt: "do the thing",
    workingDirectory: "/repo",
    timeoutMs: 1000,
    ...overrides,
  };
}

function makeOutput(): AgentOutput<{ ok: boolean }> {
  return { raw: "{}", parsed: { ok: true }, success: true, stage: "planner", durationMs: 5 };
}

function makeRunners() {
  return {
    claudeCodeRunner: { run: vi.fn().mockResolvedValue(makeOutput()) },
    codexRunner: { run: vi.fn().mockResolvedValue(makeOutput()) },
    cursorRunner: { run: vi.fn().mockResolvedValue(makeOutput()) },
    logger: { info: vi.fn() },
  };
}

describe("AgentRunner", () => {
  it("routes claude-code runtime to the ClaudeCodeRunner", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("claude-code", makeInput(), "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });

  it("routes codex runtime to the CodexRunner", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("codex", makeInput(), "plan-reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor runtime to the CursorRunner", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("cursor", makeInput(), "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("throws for an unknown runtime instead of silently routing somewhere", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await expect(
      runner.run("not-a-real-runtime" as never, makeInput(), "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });

  it("uses the input's explicit model override instead of the stage default", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("claude-code", makeInput({ model: "custom-model" }), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0];
    expect(routedInput.model).toBe("custom-model");
  });

  it("resolves a default model from the stage when none is provided on the input", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("claude-code", makeInput(), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0];
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model.length).toBeGreaterThan(0);
  });

  it("logs the routing decision with runtime, stage, and model", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner, logger } = makeRunners();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("claude-code", makeInput({ model: "m1" }), "planner", schema);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner", model: "m1" }),
      "Routing agent execution",
    );
  });
});
