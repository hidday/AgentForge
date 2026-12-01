import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput } from "../../src/runtime/runnerTypes.js";

function makeLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

const schema = z.object({ success: z.boolean() });

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    prompt: "do the thing",
    workingDirectory: "/tmp",
    timeoutMs: 1000,
    ...overrides,
  };
}

describe("AgentRunner.run", () => {
  let claudeCodeRunner: { run: ReturnType<typeof vi.fn> };
  let codexRunner: { run: ReturnType<typeof vi.fn> };
  let cursorRunner: { run: ReturnType<typeof vi.fn> };
  let logger: ReturnType<typeof makeLogger>;
  let runner: AgentRunner;

  beforeEach(() => {
    claudeCodeRunner = { run: vi.fn().mockResolvedValue({ parsed: { success: true }, raw: "" }) };
    codexRunner = { run: vi.fn().mockResolvedValue({ parsed: { success: true }, raw: "" }) };
    cursorRunner = { run: vi.fn().mockResolvedValue({ parsed: { success: true }, raw: "" }) };
    logger = makeLogger();
    runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );
  });

  it("routes to claudeCodeRunner for runtime 'claude-code'", async () => {
    const input = makeInput();
    await runner.run("claude-code", input, "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    const [routedInput, stage, routedSchema] = claudeCodeRunner.run.mock.calls[0]!;
    expect(stage).toBe("planner");
    expect(routedSchema).toBe(schema);
    expect((routedInput as AgentInput).prompt).toBe("do the thing");
  });

  it("routes to codexRunner for runtime 'codex'", async () => {
    const input = makeInput();
    await runner.run("codex", input, "plan-reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to cursorRunner for runtime 'cursor'", async () => {
    const input = makeInput();
    await runner.run("cursor", input, "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("resolves a default model from stage config when input.model is not set", async () => {
    const input = makeInput();
    await runner.run("claude-code", input, "executor", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0]! as [AgentInput];
    expect(typeof routedInput.model).toBe("string");
    expect(routedInput.model!.length).toBeGreaterThan(0);
  });

  it("preserves an explicit input.model override instead of the resolved default", async () => {
    const input = makeInput({ model: "my-custom-model" });
    await runner.run("claude-code", input, "executor", schema);

    const [routedInput] = claudeCodeRunner.run.mock.calls[0]! as [AgentInput];
    expect(routedInput.model).toBe("my-custom-model");
  });

  it("logs the routing decision with runtime, stage, and model", async () => {
    const input = makeInput();
    await runner.run("codex", input, "reviewer", schema);

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "codex", stage: "reviewer" }),
      "Routing agent execution",
    );
  });

  it("returns the output produced by the underlying runner", async () => {
    const expected = { parsed: { success: true }, raw: "raw-output", success: true };
    claudeCodeRunner.run.mockResolvedValue(expected);

    const result = await runner.run("claude-code", makeInput(), "planner", schema);
    expect(result).toBe(expected);
  });

  it("propagates a rejection from the underlying runner", async () => {
    claudeCodeRunner.run.mockRejectedValue(new Error("agent exploded"));

    await expect(runner.run("claude-code", makeInput(), "planner", schema)).rejects.toThrow(
      "agent exploded",
    );
  });

  it("throws for an unknown/unsupported runtime value", async () => {
    await expect(
      runner.run("unsupported-runtime" as never, makeInput(), "planner", schema),
    ).rejects.toThrow(/Unknown runtime/);
  });
});
