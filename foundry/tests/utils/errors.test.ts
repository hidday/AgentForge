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

describe("custom error classes", () => {
  it("PolicyViolationError carries the rule name and message", () => {
    const err = new PolicyViolationError("Diff too large", "maxDiffLines");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("PolicyViolationError");
    expect(err.message).toBe("Diff too large");
    expect(err.rule).toBe("maxDiffLines");
  });

  it("PolicyError sets statusCode 409", () => {
    const err = new PolicyError("Policy conflict");
    expect(err.name).toBe("PolicyError");
    expect(err.statusCode).toBe(409);
    expect(err.message).toBe("Policy conflict");
  });

  it("ValidationError sets statusCode 400", () => {
    const err = new ValidationError("Bad input");
    expect(err.name).toBe("ValidationError");
    expect(err.statusCode).toBe(400);
    expect(err.message).toBe("Bad input");
  });

  it("AgentTimeoutError builds a message from agent and timeoutMs", () => {
    const err = new AgentTimeoutError("executor", 5000);
    expect(err.name).toBe("AgentTimeoutError");
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(5000);
    expect(err.message).toBe('Agent "executor" timed out after 5000ms');
  });

  it("OutputParseError stores rawOutput when provided", () => {
    const err = new OutputParseError("Could not parse JSON", "not json");
    expect(err.name).toBe("OutputParseError");
    expect(err.message).toBe("Could not parse JSON");
    expect(err.rawOutput).toBe("not json");
  });

  it("OutputParseError leaves rawOutput undefined when omitted", () => {
    const err = new OutputParseError("Could not parse JSON");
    expect(err.rawOutput).toBeUndefined();
  });

  it("StateTransitionError builds a message from fromState and event", () => {
    const err = new StateTransitionError("PLANNING", "APPROVE");
    expect(err.name).toBe("StateTransitionError");
    expect(err.fromState).toBe("PLANNING");
    expect(err.event).toBe("APPROVE");
    expect(err.message).toBe('No transition from state "PLANNING" for event "APPROVE"');
  });

  it("PreflightError lists only the runtimes that failed binary or auth checks", () => {
    const summary: PreflightSummary = {
      ok: false,
      requiredRuntimes: ["claude", "codex", "cursor"],
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: true, durationMs: 5 },
        },
        {
          runtime: "codex",
          command: "codex --version",
          binaryCheck: { ok: false, error: "not found", durationMs: 3 },
          authCheck: { ok: false, durationMs: 1 },
        },
        {
          runtime: "cursor",
          command: "agent --version",
          binaryCheck: { ok: true, version: "2.0.0", durationMs: 8 },
          authCheck: { ok: false, error: "no token", durationMs: 2 },
        },
      ],
    };

    const err = new PreflightError(summary);
    expect(err.name).toBe("PreflightError");
    expect(err.message).toBe("Preflight failed for runtimes: codex, cursor");
    expect(err.result).toBe(summary);
  });

  it("PreflightError reports no failing runtimes when all checks pass", () => {
    const summary: PreflightSummary = {
      ok: true,
      requiredRuntimes: ["claude"],
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: true, durationMs: 5 },
        },
      ],
    };

    const err = new PreflightError(summary);
    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
