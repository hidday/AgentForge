import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentOutput } from "../../src/runtime/runnerTypes.js";
import { env } from "../../src/config/env.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeMockRunner(result: AgentOutput<unknown>) {
  return { run: vi.fn().mockResolvedValue(result) };
}

const schema = z.object({ value: z.string() });

const baseOutput: AgentOutput<unknown> = {
  raw: "raw",
  parsed: { value: "ok" },
  success: true,
  stage: "planner",
  durationMs: 10,
};

const baseInput = { prompt: "do work", workingDirectory: "/tmp", timeoutMs: 1000 };

describe("AgentRunner.run()", () => {
  it("dispatches to the Claude Code runner for runtime 'claude-code' with the resolved model applied", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const out = await runner.run("claude-code", baseInput, "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    const [routedInput, stage, passedSchema] = claudeCodeRunner.run.mock.calls[0]!;
    expect(routedInput).toMatchObject({ ...baseInput, model: env.CLAUDE_CODE_MODEL });
    expect(stage).toBe("planner");
    expect(passedSchema).toBe(schema);
    expect(out).toBe(baseOutput);
  });

  it("dispatches to the Codex runner for runtime 'codex' resolving the review-tier model", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("codex", baseInput, "reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    const [routedInput] = codexRunner.run.mock.calls[0]!;
    expect(routedInput.model).toBe(env.CODEX_MODEL);
  });

  it("dispatches to the Cursor runner for runtime 'cursor'", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("cursor", baseInput, "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("preserves an explicit input.model override instead of resolving one from the stage", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run(
      "claude-code",
      { ...baseInput, model: "custom-model-override" },
      "planner",
      schema,
    );

    const [routedInput] = claudeCodeRunner.run.mock.calls[0]!;
    expect(routedInput.model).toBe("custom-model-override");
  });

  it("logs the routing decision before dispatching", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await runner.run("claude-code", baseInput, "planner", schema);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner", model: env.CLAUDE_CODE_MODEL }),
      "Routing agent execution",
    );
  });

  it("propagates a rejection from the underlying runner without catching it", async () => {
    const failure = new Error("CLI exploded");
    const claudeCodeRunner = { run: vi.fn().mockRejectedValue(failure) };
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await expect(runner.run("claude-code", baseInput, "planner", schema)).rejects.toBe(failure);
  });

  it("throws for an unknown runtime value", async () => {
    const claudeCodeRunner = makeMockRunner(baseOutput);
    const codexRunner = makeMockRunner(baseOutput);
    const cursorRunner = makeMockRunner(baseOutput);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await expect(
      runner.run("not-a-real-runtime" as never, baseInput, "planner", schema),
    ).rejects.toThrow(/Unknown runtime: not-a-real-runtime/);
  });
});
