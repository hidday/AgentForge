import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput } from "../../src/runtime/runnerTypes.js";

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeMockRunner(output: unknown) {
  return { run: vi.fn().mockResolvedValue(output) };
}

const schema = z.object({ ok: z.boolean() });

const baseInput: AgentInput = {
  prompt: "do the thing",
  workingDirectory: "/work",
  timeoutMs: 1000,
};

describe("AgentRunner.run", () => {
  it("routes claude-code runtime to the ClaudeCodeRunner with a resolved model", async () => {
    const claudeCodeRunner = makeMockRunner({ raw: "{}", parsed: { ok: true }, success: true });
    const codexRunner = makeMockRunner(undefined);
    const cursorRunner = makeMockRunner(undefined);
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const result = await runner.run("claude-code", baseInput, "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    const [calledInput, calledStage, calledSchema] = claudeCodeRunner.run.mock.calls[0]!;
    expect(calledStage).toBe("planner");
    expect(calledSchema).toBe(schema);
    expect((calledInput as AgentInput).model).toBeTruthy();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(result).toEqual({ raw: "{}", parsed: { ok: true }, success: true });
    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner" }),
      "Routing agent execution",
    );
  });

  it("routes codex runtime to the CodexRunner", async () => {
    const claudeCodeRunner = makeMockRunner(undefined);
    const codexRunner = makeMockRunner({ raw: "{}", parsed: { ok: true }, success: true });
    const cursorRunner = makeMockRunner(undefined);
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    await runner.run("codex", baseInput, "reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor runtime to the CursorRunner", async () => {
    const claudeCodeRunner = makeMockRunner(undefined);
    const codexRunner = makeMockRunner(undefined);
    const cursorRunner = makeMockRunner({ raw: "{}", parsed: { ok: true }, success: true });
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      makeMockLogger() as never,
    );

    await runner.run("cursor", baseInput, "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
  });

  it("uses the caller-provided model override instead of resolving a default", async () => {
    const claudeCodeRunner = makeMockRunner({ raw: "{}", parsed: { ok: true }, success: true });
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      makeMockRunner(undefined) as never,
      makeMockRunner(undefined) as never,
      makeMockLogger() as never,
    );

    await runner.run("claude-code", { ...baseInput, model: "custom-model" }, "planner", schema);

    const [calledInput] = claudeCodeRunner.run.mock.calls[0]!;
    expect((calledInput as AgentInput).model).toBe("custom-model");
  });

  it("throws for an unknown runtime", async () => {
    const runner = new AgentRunner(
      makeMockRunner(undefined) as never,
      makeMockRunner(undefined) as never,
      makeMockRunner(undefined) as never,
      makeMockLogger() as never,
    );

    await expect(
      runner.run("unknown-runtime" as never, baseInput, "planner", schema),
    ).rejects.toThrow("Unknown runtime: unknown-runtime");
  });
});
