import { describe, it, expect, vi, beforeEach } from "vitest";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentInput } from "../../src/runtime/runnerTypes.js";
import { z } from "zod";

const schema = z.object({ ok: z.boolean() });

function makeInput(overrides: Partial<AgentInput> = {}): AgentInput {
  return {
    prompt: "do the thing",
    workingDirectory: "/tmp/work",
    timeoutMs: 1000,
    ...overrides,
  };
}

function makeRunners() {
  return {
    claudeCodeRunner: { run: vi.fn().mockResolvedValue({ raw: "", parsed: { ok: true }, success: true, stage: "planner", durationMs: 1 }) },
    codexRunner: { run: vi.fn().mockResolvedValue({ raw: "", parsed: { ok: true }, success: true, stage: "plan-reviewer", durationMs: 1 }) },
    cursorRunner: { run: vi.fn().mockResolvedValue({ raw: "", parsed: { ok: true }, success: true, stage: "executor", durationMs: 1 }) },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  };
}

describe("AgentRunner.run", () => {
  let deps: ReturnType<typeof makeRunners>;
  let runner: AgentRunner;

  beforeEach(() => {
    deps = makeRunners();
    runner = new AgentRunner(
      deps.claudeCodeRunner as never,
      deps.codexRunner as never,
      deps.cursorRunner as never,
      deps.logger as never,
    );
  });

  it("routes 'claude-code' runtime to the ClaudeCodeRunner with a resolved model", async () => {
    await runner.run("claude-code", makeInput(), "planner", schema);

    expect(deps.claudeCodeRunner.run).toHaveBeenCalledWith(
      expect.objectContaining({ model: "claude-fable-5" }),
      "planner",
      schema,
    );
    expect(deps.codexRunner.run).not.toHaveBeenCalled();
    expect(deps.cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes 'codex' runtime to the CodexRunner", async () => {
    await runner.run("codex", makeInput(), "plan-reviewer", schema);

    expect(deps.codexRunner.run).toHaveBeenCalledWith(
      expect.objectContaining({ model: "gpt-5.6-sol" }),
      "plan-reviewer",
      schema,
    );
  });

  it("routes 'cursor' runtime to the CursorRunner", async () => {
    await runner.run("cursor", makeInput(), "executor", schema);

    expect(deps.cursorRunner.run).toHaveBeenCalledWith(
      expect.objectContaining({ model: "claude-fable-5" }),
      "executor",
      schema,
    );
  });

  it("honors an explicit per-call model override instead of resolving one from the stage", async () => {
    await runner.run("claude-code", makeInput({ model: "custom-model" }), "planner", schema);

    expect(deps.claudeCodeRunner.run).toHaveBeenCalledWith(
      expect.objectContaining({ model: "custom-model" }),
      "planner",
      schema,
    );
  });

  it("throws on an unknown runtime instead of silently no-op'ing", async () => {
    await expect(
      runner.run("not-a-real-runtime" as never, makeInput(), "planner", schema),
    ).rejects.toThrow("Unknown runtime");
  });

  it("logs the routing decision before dispatching", async () => {
    await runner.run("claude-code", makeInput(), "planner", schema);

    expect(deps.logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "claude-code", stage: "planner", model: "claude-fable-5" }),
      "Routing agent execution",
    );
  });
});
