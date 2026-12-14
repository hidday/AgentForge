import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput, AgentOutput } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    prompt: "do the thing",
    workingDirectory: "/tmp/ws",
    timeoutMs: 1000,
    ...overrides,
  };
}

const schema = z.object({ ok: z.boolean() });

function makeOutput(): AgentOutput<{ ok: boolean }> {
  return { raw: "{}", parsed: { ok: true }, success: true, stage: "planner", durationMs: 1 };
}

describe("AgentRunner.run", () => {
  it("routes claude-code runtime to the ClaudeCodeRunner", async () => {
    const claudeOutput = makeOutput();
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(claudeOutput) };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const logger = makeLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input = makeInput();
    const result = await runner.run("claude-code", input, "planner", schema);

    expect(result).toBe(claudeOutput);
    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner" }),
      "Routing agent execution",
    );
  });

  it("routes codex runtime to the CodexRunner", async () => {
    const codexOutput = makeOutput();
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn().mockResolvedValue(codexOutput) };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    const result = await runner.run("codex", makeInput(), "reviewer", schema);

    expect(result).toBe(codexOutput);
    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor runtime to the CursorRunner", async () => {
    const cursorOutput = makeOutput();
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn().mockResolvedValue(cursorOutput) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    const result = await runner.run("cursor", makeInput(), "executor", schema);

    expect(result).toBe(cursorOutput);
    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
  });

  it("throws for an unknown runtime instead of silently no-oping", async () => {
    const runner = new AgentRunner(
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await expect(
      runner.run("not-a-real-runtime" as never, makeInput(), "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });

  it("passes through an explicit model override instead of resolving a default", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput({ model: "pinned-model-x" }), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0];
    expect(routedInput.model).toBe("pinned-model-x");
  });

  it("resolves a default model from stage config when none is provided on the input", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput(), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0];
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model.length).toBeGreaterThan(0);
  });
});
