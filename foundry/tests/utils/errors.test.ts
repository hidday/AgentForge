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
  it("sets message, name and the rule that was violated", () => {
    const err = new PolicyViolationError("Diff exceeds max lines", "maxDiffLines");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PolicyViolationError");
    expect(err.message).toBe("Diff exceeds max lines");
    expect(err.rule).toBe("maxDiffLines");
  });
});

describe("PolicyError", () => {
  it("sets message, name and a 409 statusCode", () => {
    const err = new PolicyError("Run is not in a state that allows this action");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PolicyError");
    expect(err.message).toBe("Run is not in a state that allows this action");
    expect(err.statusCode).toBe(409);
  });
});

describe("ValidationError", () => {
  it("sets message, name and a 400 statusCode", () => {
    const err = new ValidationError("Missing required field: issueId");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ValidationError");
    expect(err.message).toBe("Missing required field: issueId");
    expect(err.statusCode).toBe(400);
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message from the agent name and timeout, and exposes both properties", () => {
    const err = new AgentTimeoutError("executor", 120_000);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AgentTimeoutError");
    expect(err.message).toBe('Agent "executor" timed out after 120000ms');
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(120_000);
  });
});

describe("OutputParseError", () => {
  it("sets message and name, with rawOutput undefined when not provided", () => {
    const err = new OutputParseError("Could not parse structured output");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("OutputParseError");
    expect(err.message).toBe("Could not parse structured output");
    expect(err.rawOutput).toBeUndefined();
  });

  it("retains the raw CLI output when provided", () => {
    const err = new OutputParseError("Could not parse structured output", "not json at all");
    expect(err.rawOutput).toBe("not json at all");
  });
});

describe("StateTransitionError", () => {
  it("builds a message describing the invalid transition and exposes fromState/event", () => {
    const err = new StateTransitionError("Done", "APPROVE_PLAN");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("StateTransitionError");
    expect(err.message).toBe('No transition from state "Done" for event "APPROVE_PLAN"');
    expect(err.fromState).toBe("Done");
    expect(err.event).toBe("APPROVE_PLAN");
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
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 5 },
          authCheck: { ok: false, durationMs: 3, error: "not logged in" },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: true, version: "2.0.0", durationMs: 4 },
          authCheck: { ok: true, durationMs: 2 },
        },
      ],
      ...overrides,
    };
  }

  it("lists only the runtimes that failed their binary or auth check in the message", () => {
    const summary = makeSummary();
    const err = new PreflightError(summary);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PreflightError");
    expect(err.message).toBe("Preflight failed for runtimes: claude");
    expect(err.result).toBe(summary);
  });

  it("lists multiple failing runtimes, comma-separated", () => {
    const summary = makeSummary({
      results: [
        {
          runtime: "claude",
          command: "claude",
          binaryCheck: { ok: false, durationMs: 5, error: "not found" },
          authCheck: { ok: false, durationMs: 0 },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: true, durationMs: 4 },
          authCheck: { ok: false, durationMs: 2, error: "expired token" },
        },
      ],
    });
    const err = new PreflightError(summary);
    expect(err.message).toBe("Preflight failed for runtimes: claude, codex");
  });

  it("lists no runtimes when every check passed", () => {
    const summary = makeSummary({
      ok: true,
      results: [
        {
          runtime: "claude",
          command: "claude",
          binaryCheck: { ok: true, durationMs: 5 },
          authCheck: { ok: true, durationMs: 3 },
        },
      ],
    });
    const err = new PreflightError(summary);
    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
