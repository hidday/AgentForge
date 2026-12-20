import { describe, it, expect } from "vitest";
import {
  PolicyViolationError,
  PolicyError,
  ValidationError,
  AgentTimeoutError,
  OutputParseError,
  StateTransitionError,
  PreflightError,
  type PreflightSummary,
} from "../../src/utils/errors.js";

describe("PolicyViolationError", () => {
  it("carries the violated rule name and the message", () => {
    const err = new PolicyViolationError("too many files changed", "maxFilesChanged");
    expect(err.message).toBe("too many files changed");
    expect(err.rule).toBe("maxFilesChanged");
    expect(err.name).toBe("PolicyViolationError");
    expect(err).toBeInstanceOf(Error);
  });
});

describe("PolicyError", () => {
  it("has a 409 status code", () => {
    const err = new PolicyError("conflicting policy");
    expect(err.statusCode).toBe(409);
    expect(err.name).toBe("PolicyError");
  });
});

describe("ValidationError", () => {
  it("has a 400 status code", () => {
    const err = new ValidationError("bad input");
    expect(err.statusCode).toBe(400);
    expect(err.name).toBe("ValidationError");
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message including the agent name and timeout", () => {
    const err = new AgentTimeoutError("executor", 120_000);
    expect(err.message).toBe('Agent "executor" timed out after 120000ms');
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(120_000);
    expect(err.name).toBe("AgentTimeoutError");
  });
});

describe("OutputParseError", () => {
  it("stores the raw output alongside the message when provided", () => {
    const err = new OutputParseError("invalid JSON", "{not json");
    expect(err.message).toBe("invalid JSON");
    expect(err.rawOutput).toBe("{not json");
    expect(err.name).toBe("OutputParseError");
  });

  it("allows omitting the raw output", () => {
    const err = new OutputParseError("invalid JSON");
    expect(err.rawOutput).toBeUndefined();
  });
});

describe("StateTransitionError", () => {
  it("builds a descriptive message from the from-state and event", () => {
    const err = new StateTransitionError("Done", "RUN_REQUESTED");
    expect(err.message).toBe('No transition from state "Done" for event "RUN_REQUESTED"');
    expect(err.fromState).toBe("Done");
    expect(err.event).toBe("RUN_REQUESTED");
  });
});

describe("PreflightError", () => {
  it("lists only the runtimes that failed binary or auth checks", () => {
    const result: PreflightSummary = {
      ok: false,
      requiredRuntimes: ["claude-code", "codex", "cursor"],
      results: [
        {
          runtime: "claude-code",
          command: "claude",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 5 },
          authCheck: { ok: true, durationMs: 5 },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: false, error: "not found", durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
        {
          runtime: "cursor",
          command: "agent",
          binaryCheck: { ok: true, durationMs: 2 },
          authCheck: { ok: false, error: "unauthorized", durationMs: 2 },
        },
      ],
    };

    const err = new PreflightError(result);

    expect(err.message).toBe("Preflight failed for runtimes: codex, cursor");
    expect(err.result).toBe(result);
    expect(err.name).toBe("PreflightError");
  });

  it("produces an empty runtime list in the message when all checks pass", () => {
    const result: PreflightSummary = {
      ok: true,
      requiredRuntimes: ["claude-code"],
      results: [
        {
          runtime: "claude-code",
          command: "claude",
          binaryCheck: { ok: true, durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
    };

    const err = new PreflightError(result);

    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
