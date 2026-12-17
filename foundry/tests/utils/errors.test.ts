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
  it("sets the message, name, and rule", () => {
    const err = new PolicyViolationError("not allowed", "some_rule");
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("not allowed");
    expect(err.name).toBe("PolicyViolationError");
    expect(err.rule).toBe("some_rule");
  });
});

describe("PolicyError", () => {
  it("sets the message, name, and a 409 status code", () => {
    const err = new PolicyError("wrong state");
    expect(err.message).toBe("wrong state");
    expect(err.name).toBe("PolicyError");
    expect(err.statusCode).toBe(409);
  });
});

describe("ValidationError", () => {
  it("sets the message, name, and a 400 status code", () => {
    const err = new ValidationError("bad input");
    expect(err.message).toBe("bad input");
    expect(err.name).toBe("ValidationError");
    expect(err.statusCode).toBe(400);
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message from the agent name and timeout, and exposes both as fields", () => {
    const err = new AgentTimeoutError("executor", 600_000);
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AgentTimeoutError");
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(600_000);
    expect(err.message).toBe('Agent "executor" timed out after 600000ms');
  });
});

describe("OutputParseError", () => {
  it("sets the message and name, and exposes rawOutput when given", () => {
    const err = new OutputParseError("could not parse", "garbage output");
    expect(err.message).toBe("could not parse");
    expect(err.name).toBe("OutputParseError");
    expect(err.rawOutput).toBe("garbage output");
  });

  it("leaves rawOutput undefined when not given", () => {
    const err = new OutputParseError("could not parse");
    expect(err.rawOutput).toBeUndefined();
  });
});

describe("StateTransitionError", () => {
  it("builds a message from the current state and event, and exposes both as fields", () => {
    const err = new StateTransitionError("Planning", "approve_review");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("StateTransitionError");
    expect(err.fromState).toBe("Planning");
    expect(err.event).toBe("approve_review");
    expect(err.message).toBe(
      'No transition from state "Planning" for event "approve_review"',
    );
  });
});

describe("PreflightError", () => {
  function makeResult(overrides: Partial<PreflightSummary> = {}): PreflightSummary {
    return {
      ok: false,
      requiredRuntimes: ["claude-code", "codex"],
      results: [
        {
          runtime: "claude-code",
          command: "claude",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: false, durationMs: 5, error: "not authenticated" },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: true, version: "2.0.0", durationMs: 8 },
          authCheck: { ok: true, durationMs: 4 },
        },
      ],
      ...overrides,
    };
  }

  it("lists only the runtimes with a failing binary or auth check in the message", () => {
    const result = makeResult();
    const err = new PreflightError(result);

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PreflightError");
    expect(err.message).toBe("Preflight failed for runtimes: claude-code");
    expect(err.result).toBe(result);
  });

  it("lists a runtime whose binary check failed even if auth passed", () => {
    const result = makeResult({
      results: [
        {
          runtime: "claude-code",
          command: "claude",
          binaryCheck: { ok: false, error: "not found", durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
    });
    const err = new PreflightError(result);
    expect(err.message).toBe("Preflight failed for runtimes: claude-code");
  });

  it("lists every runtime when all fail", () => {
    const result = makeResult();
    result.results[1].authCheck = { ok: false, durationMs: 4, error: "boom" };
    const err = new PreflightError(result);
    expect(err.message).toBe("Preflight failed for runtimes: claude-code, codex");
  });

  it("produces an empty failure list in the message when every runtime passes", () => {
    const result = makeResult({
      results: [
        {
          runtime: "claude-code",
          command: "claude",
          binaryCheck: { ok: true, durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
    });
    const err = new PreflightError(result);
    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
