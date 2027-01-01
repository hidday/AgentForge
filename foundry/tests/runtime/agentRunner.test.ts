import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput, AgentOutput } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

const schema = z.object({ value: z.string() });

function makeOutput(): AgentOutput<{ value: string }> {
  return { raw: "{}", parsed: { value: "ok" }, success: true, stage: "planner", durationMs: 1 };
}

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return { prompt: "do it", workingDirectory: "/tmp", timeoutMs: 1000, ...overrides };
}

describe("AgentRunner.run", () => {
  it("routes claude-code runtime to the claudeCodeRunner", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn() };
    const logger = makeLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const out = await runner.run("claude-code", makeInput(), "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledOnce();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(out.parsed.value).toBe("ok");
  });

  it("routes codex runtime to the codexRunner", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const cursorRunner = { run: vi.fn() };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await runner.run("codex", makeInput(), "plan-reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledOnce();
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor runtime to the cursorRunner", async () => {
    const claudeCodeRunner = { run: vi.fn() };
    const codexRunner = { run: vi.fn() };
    const cursorRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeLogger() as never,
    );

    await runner.run("cursor", makeInput(), "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledOnce();
  });

  it("uses the explicit model from input when provided, without resolving a default", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput({ model: "custom-model" }), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0]!;
    expect((routedInput as AgentInput).model).toBe("custom-model");
  });

  it("resolves a default model from stage/env when input has none", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await runner.run("claude-code", makeInput(), "planner", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0]!;
    expect(typeof (routedInput as AgentInput).model).toBe("string");
    expect((routedInput as AgentInput).model!.length).toBeGreaterThan(0);
  });

  it("logs the routing decision", async () => {
    const claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    const logger = makeLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      logger as never,
    );

    await runner.run("claude-code", makeInput(), "planner", schema);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner" }),
      "Routing agent execution",
    );
  });

  it("throws for an unknown runtime", async () => {
    const runner = new AgentRunner(
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      { run: vi.fn() } as never,
      makeLogger() as never,
    );

    await expect(
      runner.run("bogus" as never, makeInput(), "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });
});
