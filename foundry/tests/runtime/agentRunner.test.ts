import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput } from "../../src/runtime/runnerTypes.js";
import { env } from "../../src/config/env.js";

function makeMockLogger() {
  return {
    info: vi.fn(),
    error: vi.fn(),
    warn: vi.fn(),
    debug: vi.fn(),
  };
}

const schema = z.object({ ok: z.boolean() });

const baseInput: AgentInput = {
  prompt: "do the thing",
  workingDirectory: "/tmp/work",
  timeoutMs: 1000,
};

function makeOutput(raw: string) {
  return { raw, parsed: { ok: true }, success: true, stage: "planner" as const, durationMs: 1 };
}

describe("AgentRunner.run()", () => {
  it("routes to the claude-code runner and passes the resolved model through", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput("claude")) };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("claude-code", baseInput, "planner", schema);

    expect(result.raw).toBe("claude");
    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    const [routedInput, stageArg, schemaArg] = claudeCodeRunner.run.mock.calls[0];
    expect(routedInput.model).toBe(env.CLAUDE_CODE_MODEL);
    expect(routedInput.prompt).toBe(baseInput.prompt);
    expect(stageArg).toBe("planner");
    expect(schemaArg).toBe(schema);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner" }),
      expect.any(String),
    );
  });

  it("routes to the codex runner for the codex runtime", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn().mockResolvedValue(makeOutput("codex")) };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    const result = await runner.run("codex", baseInput, "plan-reviewer", schema);

    expect(result.raw).toBe("codex");
    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to the cursor runner for the cursor runtime", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn().mockResolvedValue(makeOutput("cursor")) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    const result = await runner.run("cursor", baseInput, "executor", schema);

    expect(result.raw).toBe("cursor");
    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
  });

  it("uses an explicit input.model override instead of resolving one from stage/env", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput("claude")) };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    await runner.run("claude-code", { ...baseInput, model: "custom-model" }, "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0];
    expect(routedInput.model).toBe("custom-model");
  });

  it("throws for an unknown/unsupported runtime value", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    await expect(
      runner.run("not-a-real-runtime" as never, baseInput, "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });
});
