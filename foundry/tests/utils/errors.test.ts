import { describe, expect, it } from "vitest";
import {
  AgentTimeoutError,
  OutputParseError,
  PolicyError,
  PolicyViolationError,
  PreflightError,
  type PreflightSummary,
  StateTransitionError,
  ValidationError,
} from "../../src/utils/errors.js";

describe("PolicyViolationError", () => {
  it("carries the message and rule", () => {
    const err = new PolicyViolationError("not allowed", "no-force-push");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PolicyViolationError");
    expect(err.message).toBe("not allowed");
    expect(err.rule).toBe("no-force-push");
  });
});

describe("PolicyError", () => {
  it("has a 409 status code and the message", () => {
    const err = new PolicyError("policy denied");
    expect(err.name).toBe("PolicyError");
    expect(err.statusCode).toBe(409);
    expect(err.message).toBe("policy denied");
  });
});

describe("ValidationError", () => {
  it("has a 400 status code and the message", () => {
    const err = new ValidationError("bad input");
    expect(err.name).toBe("ValidationError");
    expect(err.statusCode).toBe(400);
    expect(err.message).toBe("bad input");
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message from the agent name and timeout", () => {
    const err = new AgentTimeoutError("executor", 5000);
    expect(err.name).toBe("AgentTimeoutError");
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(5000);
    expect(err.message).toBe('Agent "executor" timed out after 5000ms');
  });
});

describe("OutputParseError", () => {
  it("stores the raw output when provided", () => {
    const err = new OutputParseError("could not parse", "{not json");
    expect(err.name).toBe("OutputParseError");
    expect(err.message).toBe("could not parse");
    expect(err.rawOutput).toBe("{not json");
  });

  it("allows rawOutput to be omitted", () => {
    const err = new OutputParseError("could not parse");
    expect(err.rawOutput).toBeUndefined();
  });
});

describe("StateTransitionError", () => {
  it("builds a message from the from-state and event", () => {
    const err = new StateTransitionError("Planning", "approve");
    expect(err.name).toBe("StateTransitionError");
    expect(err.fromState).toBe("Planning");
    expect(err.event).toBe("approve");
    expect(err.message).toBe('No transition from state "Planning" for event "approve"');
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
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: true, durationMs: 5 },
        },
        {
          runtime: "codex",
          command: "codex",
          binaryCheck: { ok: false, error: "not found", durationMs: 2 },
          authCheck: { ok: true, durationMs: 1 },
        },
        {
          runtime: "cursor",
          command: "cursor",
          binaryCheck: { ok: true, version: "2.0.0", durationMs: 3 },
          authCheck: { ok: false, error: "unauthenticated", durationMs: 4 },
        },
      ],
    };

    const err = new PreflightError(result);
    expect(err.name).toBe("PreflightError");
    expect(err.message).toBe("Preflight failed for runtimes: codex, cursor");
    expect(err.result).toBe(result);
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
