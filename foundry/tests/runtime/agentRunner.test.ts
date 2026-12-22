import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput, AgentOutput } from "../../src/runtime/runnerTypes.js";

const schema = z.object({ ok: z.boolean() });

function makeOutput(): AgentOutput {
  return { raw: "{}", parsed: { ok: true }, success: true, stage: "planner", durationMs: 1 };
}

function makeLogger() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
}

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return { prompt: "do it", workingDirectory: "/tmp", timeoutMs: 1000, ...overrides };
}

describe("AgentRunner.run", () => {
  let claudeCodeRunner: { run: ReturnType<typeof vi.fn> };
  let codexRunner: { run: ReturnType<typeof vi.fn> };
  let cursorRunner: { run: ReturnType<typeof vi.fn> };
  let logger: ReturnType<typeof makeLogger>;
  let runner: AgentRunner;

  beforeEach(() => {
    claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    codexRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    cursorRunner = { run: vi.fn().mockResolvedValue(makeOutput()) };
    logger = makeLogger();
    runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );
  });

  it("routes to claudeCodeRunner for runtime 'claude-code'", async () => {
    await runner.run("claude-code", makeInput(), "planner", schema);
    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to codexRunner for runtime 'codex'", async () => {
    await runner.run("codex", makeInput(), "reviewer", schema);
    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes to cursorRunner for runtime 'cursor'", async () => {
    await runner.run("cursor", makeInput(), "executor", schema);
    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("resolves a default model for the stage when input.model is not set", async () => {
    await runner.run("claude-code", makeInput(), "planner", schema);
    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [AgentInput];
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model!.length).toBeGreaterThan(0);
  });

  it("preserves an explicit per-call model override instead of the resolved default", async () => {
    await runner.run("claude-code", makeInput({ model: "custom-model-xyz" }), "planner", schema);
    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [AgentInput];
    expect(routedInput.model).toBe("custom-model-xyz");
  });

  it("passes stage and schema through unchanged to the selected runner", async () => {
    await runner.run("codex", makeInput(), "reviewer", schema);
    const [, stage, passedSchema] = codexRunner.run.mock.calls[0] as [AgentInput, string, unknown];
    expect(stage).toBe("reviewer");
    expect(passedSchema).toBe(schema);
  });

  it("logs the routing decision with runtime, stage, and model", async () => {
    await runner.run("claude-code", makeInput(), "planner", schema);
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner" }),
      "Routing agent execution",
    );
  });

  it("throws for an unknown runtime value instead of silently routing", async () => {
    await expect(
      runner.run("not-a-real-runtime" as never, makeInput(), "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });

  it("returns exactly what the selected runner resolves", async () => {
    const output = makeOutput();
    claudeCodeRunner.run.mockResolvedValue(output);
    const result = await runner.run("claude-code", makeInput(), "planner", schema);
    expect(result).toBe(output);
  });

  it("propagates a rejection from the selected runner", async () => {
    const error = new Error("CLI crashed");
    codexRunner.run.mockRejectedValue(error);
    await expect(runner.run("codex", makeInput(), "reviewer", schema)).rejects.toThrow(
      "CLI crashed",
    );
  });
});
