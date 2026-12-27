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
  it("carries the message and rule, and is a named Error", () => {
    const error = new PolicyViolationError("file touched a protected path", "no-protected-paths");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PolicyViolationError");
    expect(error.message).toBe("file touched a protected path");
    expect(error.rule).toBe("no-protected-paths");
  });
});

describe("PolicyError", () => {
  it("has a 409 status code and the given message", () => {
    const error = new PolicyError("policy conflict");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PolicyError");
    expect(error.message).toBe("policy conflict");
    expect(error.statusCode).toBe(409);
  });
});

describe("ValidationError", () => {
  it("has a 400 status code and the given message", () => {
    const error = new ValidationError("bad input");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("ValidationError");
    expect(error.message).toBe("bad input");
    expect(error.statusCode).toBe(400);
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message from the agent name and timeout, and exposes both as fields", () => {
    const error = new AgentTimeoutError("executor", 120_000);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("AgentTimeoutError");
    expect(error.message).toBe('Agent "executor" timed out after 120000ms');
    expect(error.agent).toBe("executor");
    expect(error.timeoutMs).toBe(120_000);
  });
});

describe("OutputParseError", () => {
  it("carries the message and optional raw output", () => {
    const error = new OutputParseError("could not parse JSON", "garbled stdout");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("OutputParseError");
    expect(error.message).toBe("could not parse JSON");
    expect(error.rawOutput).toBe("garbled stdout");
  });

  it("leaves rawOutput undefined when not provided", () => {
    const error = new OutputParseError("could not parse JSON");
    expect(error.rawOutput).toBeUndefined();
  });
});

describe("StateTransitionError", () => {
  it("builds a message from the from-state and event, and exposes both as fields", () => {
    const error = new StateTransitionError("planning", "approve");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("StateTransitionError");
    expect(error.message).toBe('No transition from state "planning" for event "approve"');
    expect(error.fromState).toBe("planning");
    expect(error.event).toBe("approve");
  });
});

describe("PreflightError", () => {
  function makeSummary(overrides: Partial<PreflightSummary> = {}): PreflightSummary {
    return {
      ok: false,
      requiredRuntimes: ["claude", "codex"],
      results: [
        {
          runtime: "claude",
          command: "claude",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: false, durationMs: 5, error: "not logged in" },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: false, error: "not found", durationMs: 2 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
      ...overrides,
    };
  }

  it("lists only the runtimes that failed their binary or auth check in the message", () => {
    const summary = makeSummary();
    const error = new PreflightError(summary);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("PreflightError");
    expect(error.message).toBe("Preflight failed for runtimes: claude, codex");
    expect(error.result).toBe(summary);
  });

  it("produces an empty failure list when all checks passed", () => {
    const summary = makeSummary({
      results: [
        {
          runtime: "claude",
          command: "claude",
          binaryCheck: { ok: true, durationMs: 10 },
          authCheck: { ok: true, durationMs: 5 },
        },
      ],
    });
    const error = new PreflightError(summary);
    expect(error.message).toBe("Preflight failed for runtimes: ");
  });
});
