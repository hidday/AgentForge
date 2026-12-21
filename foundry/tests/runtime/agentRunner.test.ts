import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";
import { AgentRunner } from "../../src/runtime/agentRunner.js";
import type { AgentOutput } from "../../src/runtime/runnerTypes.js";

const schema = z.object({ value: z.string() });

function makeMockLogger() {
  return { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
}

function makeOutput<T>(parsed: T): AgentOutput<T> {
  return { raw: "raw", parsed, success: true, stage: "planner", durationMs: 10 };
}

describe("AgentRunner.run()", () => {
  let claudeCodeRunner: { run: ReturnType<typeof vi.fn> };
  let codexRunner: { run: ReturnType<typeof vi.fn> };
  let cursorRunner: { run: ReturnType<typeof vi.fn> };
  let logger: ReturnType<typeof makeMockLogger>;
  let runner: AgentRunner;

  beforeEach(() => {
    claudeCodeRunner = { run: vi.fn().mockResolvedValue(makeOutput({ value: "claude" })) };
    codexRunner = { run: vi.fn().mockResolvedValue(makeOutput({ value: "codex" })) };
    cursorRunner = { run: vi.fn().mockResolvedValue(makeOutput({ value: "cursor" })) };
    logger = makeMockLogger();
    runner = new AgentRunner(
      claudeCodeRunner as never,
      codexRunner as never,
      cursorRunner as never,
      logger as never,
    );
  });

  it("routes to claudeCodeRunner.run() for runtime claude-code", async () => {
    const out = await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      schema,
    );

    expect(claudeCodeRunner.run).toHaveBeenCalledTimes(1);
    expect(codexRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
    expect(out.parsed.value).toBe("claude");
  });

  it("routes to codexRunner.run() for runtime codex", async () => {
    await runner.run(
      "codex",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "plan-reviewer",
      schema,
    );

    expect(codexRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(cursorRunner.run).not.toHaveBeenCalled();
  });

  it("routes to cursorRunner.run() for runtime cursor", async () => {
    await runner.run(
      "cursor",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "executor",
      schema,
    );

    expect(cursorRunner.run).toHaveBeenCalledTimes(1);
    expect(claudeCodeRunner.run).not.toHaveBeenCalled();
    expect(codexRunner.run).not.toHaveBeenCalled();
  });

  it("resolves the model from env/stage tier when input.model is not provided", async () => {
    await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "planner",
      schema,
    );

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [{ model?: string }];
    expect(routedInput.model).toBe("claude-fable-5");
  });

  it("uses a review-tier model for a review-stage runtime", async () => {
    await runner.run(
      "codex",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "reviewer",
      schema,
    );

    const [routedInput] = codexRunner.run.mock.calls[0] as [{ model?: string }];
    expect(routedInput.model).toBe("gpt-5.6-sol");
  });

  it("uses a research-tier model for a research-stage runtime", async () => {
    await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "distillation",
      schema,
    );

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [{ model?: string }];
    expect(routedInput.model).toBe("claude-opus-4-8");
  });

  it("preserves an explicit input.model override instead of resolving one", async () => {
    await runner.run(
      "claude-code",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000, model: "custom-model" },
      "planner",
      schema,
    );

    const [routedInput] = claudeCodeRunner.run.mock.calls[0] as [{ model?: string }];
    expect(routedInput.model).toBe("custom-model");
  });

  it("passes through the stage and schema arguments unchanged", async () => {
    await runner.run(
      "claude-code",
      { prompt: "my prompt", workingDirectory: "/tmp", timeoutMs: 5000 },
      "executor",
      schema,
    );

    const [routedInput, stage, passedSchema] = claudeCodeRunner.run.mock.calls[0] as [
      { prompt: string },
      string,
      unknown,
    ];
    expect(routedInput.prompt).toBe("my prompt");
    expect(stage).toBe("executor");
    expect(passedSchema).toBe(schema);
  });

  it("logs the routing decision", async () => {
    await runner.run(
      "cursor",
      { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
      "executor",
      schema,
    );

    expect(logger.info).toHaveBeenCalledWith(
      expect.objectContaining({ runtime: "cursor", stage: "executor" }),
      "Routing agent execution",
    );
  });

  it("throws for an unknown runtime", async () => {
    await expect(
      runner.run(
        "unknown-runtime" as never,
        { prompt: "x", workingDirectory: "/tmp", timeoutMs: 1000 },
        "planner",
        schema,
      ),
    ).rejects.toThrow(/Unknown runtime/);
  });
});
