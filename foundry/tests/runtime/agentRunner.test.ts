import { describe, it, expect, vi } from "vitest";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import { z } from "zod";

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

const schema = z.object({ value: z.string() });

const baseInput = {
  prompt: "do the thing",
  workingDirectory: "/tmp",
  timeoutMs: 1000,
};

function buildRunners() {
  const claudeCodeRunner = { run: vi.fn().mockResolvedValue({ raw: "r", parsed: { value: "claude" }, success: true, stage: "planner", durationMs: 1 }) };
  const codexRunner = { run: vi.fn().mockResolvedValue({ raw: "r", parsed: { value: "codex" }, success: true, stage: "reviewer", durationMs: 1 }) };
  const cursorRunner = { run: vi.fn().mockResolvedValue({ raw: "r", parsed: { value: "cursor" }, success: true, stage: "executor", durationMs: 1 }) };
  return { claudeCodeRunner, codexRunner, cursorRunner };
}

describe("AgentRunner.run() — dispatch by runtime", () => {
  it("routes to claudeCodeRunner for runtime='claude-code'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const logger = makeLogger();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const out = await agentRunner.run("claude-code", baseInput, "planner", schema);

    expect(out.parsed).toEqual({ value: "claude" });
    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to codexRunner for runtime='codex'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    const out = await agentRunner.run("codex", baseInput, "reviewer", schema);

    expect(out.parsed).toEqual({ value: "codex" });
    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes to cursorRunner for runtime='cursor'", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    const out = await agentRunner.run("cursor", baseInput, "executor", schema);

    expect(out.parsed).toEqual({ value: "cursor" });
    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
  });

  it("throws for an unknown runtime instead of silently routing", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await expect(
      agentRunner.run("not-a-real-runtime" as never, baseInput, "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("uses the caller-supplied model instead of resolving one from the stage when input.model is set", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await agentRunner.run("claude-code", { ...baseInput, model: "custom-model-x" }, "planner", schema);

    const passedInput = claudeCodeRunner.run.mock.calls[0]![0] as { model?: string };
    expect(passedInput.model).toBe("custom-model-x");
  });

  it("resolves a model from the stage's tier when input.model is unset", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await agentRunner.run("claude-code", baseInput, "planner", schema);

    const passedInput = claudeCodeRunner.run.mock.calls[0]![0] as { model?: string };
    expect(typeof passedInput.model).toBe("string");
    expect(passedInput.model!.length).toBeGreaterThan(0);
  });

  it("logs the routing decision with runtime, stage, and resolved model", async () => {
    const { claudeCodeRunner, codexRunner, cursorRunner } = buildRunners();
    const logger = makeLogger();
    const agentRunner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    await agentRunner.run("codex", baseInput, "reviewer", schema);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "codex", stage: "reviewer" }),
      "Routing agent execution",
    );
  });
});
