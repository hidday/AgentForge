import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import { env } from "../../src/config/env.js";
import { resolveAgentModel } from "../../src/config/agentModels.js";
import type { AgentInput, AgentOutput } from "../../src/runtime/runnerTypes.js";
import type { Stage } from "../../src/schemas/cliProtocol.js";

vi.mock("../../src/config/agentModels.js", () => ({
  resolveAgentModel: vi.fn(),
}));

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeSubRunner(output: AgentOutput) {
  return { run: vi.fn().mockResolvedValue(output) };
}

function fakeOutput(stage: Stage): AgentOutput {
  return {
    raw: "raw-output",
    parsed: { success: true },
    success: true,
    stage,
    durationMs: 10,
  };
}

const schema = z.object({ success: z.boolean() });

describe("AgentRunner.run()", () => {
  beforeEach(() => {
    vi.mocked(resolveAgentModel).mockReset();
    vi.mocked(resolveAgentModel).mockReturnValue("resolved-model");
  });

  it("routes claude-code to the ClaudeCodeRunner with the routed (model-resolved) input", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("planner"));
    const codexRunner = makeSubRunner(fakeOutput("planner"));
    const cursorRunner = makeSubRunner(fakeOutput("planner"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 };
    const out = await runner.run("claude-code", input, "planner", schema);

    expect(claudeCodeRunner.run).toHaveBeenCalledWith(
      { ...input, model: "resolved-model" },
      "planner",
      schema,
    );
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(out.parsed).toEqual({ success: true });
    expect(logger.info).toHaveBeenCalledWith(
      { runtime: "claude-code", stage: "planner", model: "resolved-model" },
      "Routing agent execution",
    );
  });

  it("routes codex to the CodexRunner with the routed input", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("reviewer"));
    const codexRunner = makeSubRunner(fakeOutput("reviewer"));
    const cursorRunner = makeSubRunner(fakeOutput("reviewer"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 };
    await runner.run("codex", input, "reviewer", schema);

    expect(codexRunner.run).toHaveBeenCalledWith(
      { ...input, model: "resolved-model" },
      "reviewer",
      schema,
    );
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes cursor to the CursorRunner with the routed input", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("executor"));
    const codexRunner = makeSubRunner(fakeOutput("executor"));
    const cursorRunner = makeSubRunner(fakeOutput("executor"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 };
    await runner.run("cursor", input, "executor", schema);

    expect(cursorRunner.run).toHaveBeenCalledWith(
      { ...input, model: "resolved-model" },
      "executor",
      schema,
    );
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("resolves the model via resolveAgentModel(stage, env) when input.model is not already set", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("planner"));
    const codexRunner = makeSubRunner(fakeOutput("planner"));
    const cursorRunner = makeSubRunner(fakeOutput("planner"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 };
    await runner.run("claude-code", input, "planner", schema);

    expect(resolveAgentModel).toHaveBeenCalledTimes(1);
    expect(resolveAgentModel).toHaveBeenCalledWith("planner", env);
  });

  it("skips resolveAgentModel and keeps the caller-supplied model when input.model is already set", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("planner"));
    const codexRunner = makeSubRunner(fakeOutput("planner"));
    const cursorRunner = makeSubRunner(fakeOutput("planner"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = {
      prompt: "x",
      workingDirectory: "/tmp",
      timeoutMs: 1000,
      model: "caller-supplied-model",
    };
    await runner.run("claude-code", input, "planner", schema);

    expect(resolveAgentModel).not.toHaveBeenCalled();
    expect(claudeCodeRunner.run).toHaveBeenCalledWith(
      { ...input, model: "caller-supplied-model" },
      "planner",
      schema,
    );
  });

  it("throws for an unknown/unsupported runtime value without calling any sub-runner", async () => {
    const claudeCodeRunner = makeSubRunner(fakeOutput("planner"));
    const codexRunner = makeSubRunner(fakeOutput("planner"));
    const cursorRunner = makeSubRunner(fakeOutput("planner"));
    const logger = makeMockLogger();
    const runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );

    const input: AgentInput = { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 };
    await expect(
      runner.run("totally-bogus" as never, input, "planner", schema),
    ).rejects.toThrow("Unknown runtime: totally-bogus");

    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });
});
