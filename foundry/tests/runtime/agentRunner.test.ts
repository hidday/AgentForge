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
    workingDirectory: "/tmp/work",
    timeoutMs: 1000,
    ...overrides,
  };
}

const schema = z.object({ ok: z.boolean() });

function makeOutput(): AgentOutput<{ ok: boolean }> {
  return { raw: "raw", parsed: { ok: true }, success: true, stage: "planner", durationMs: 10 };
}

describe("AgentRunner.run", () => {
  it("routes to claudeCodeRunner for the claude-code runtime", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    const result = await runner.run("claude-code", makeInput(), "planner", schema);

    expect(result).toEqual(makeOutput());
    expect(claudeCodeRunner.run).toHaveBeenCalledOnce();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to codexRunner for the codex runtime", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await runner.run("codex", makeInput(), "planner", schema);

    expect(codexRunner.run).toHaveBeenCalledOnce();
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes to cursorRunner for the cursor runtime", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await runner.run("cursor", makeInput(), "planner", schema);

    expect(cursorRunner.run).toHaveBeenCalledOnce();
  });

  it("throws for an unknown runtime instead of silently routing nowhere", async () => {
    const runner = new AgentRunner(
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await expect(
      runner.run("totally-unknown" as never, makeInput(), "planner", schema),
    ).rejects.toThrow("Unknown runtime");
  });

  it("uses the input's model override instead of resolving a default when provided", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput({ model: "explicit-model" }), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [AgentInput];
    expect(routedInput.model).toBe("explicit-model");
    expect(routedInput.prompt).toBe("do the thing");
  });

  it("resolves a default model from stage/env when no override is given", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput(), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [AgentInput];
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model!.length).toBeGreaterThan(0);
  });
});
