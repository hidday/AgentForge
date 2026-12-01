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
  it("sets message, name, and the rule property", () => {
    const err = new PolicyViolationError("Cannot touch protected path", "no-protected-paths");

    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("Cannot touch protected path");
    expect(err.name).toBe("PolicyViolationError");
    expect(err.rule).toBe("no-protected-paths");
  });
});

describe("PolicyError", () => {
  it("sets message, name, and statusCode 409", () => {
    const err = new PolicyError("Conflicting policy");

    expect(err.message).toBe("Conflicting policy");
    expect(err.name).toBe("PolicyError");
    expect(err.statusCode).toBe(409);
  });
});

describe("ValidationError", () => {
  it("sets message, name, and statusCode 400", () => {
    const err = new ValidationError("Missing field: reason");

    expect(err.message).toBe("Missing field: reason");
    expect(err.name).toBe("ValidationError");
    expect(err.statusCode).toBe(400);
  });
});

describe("AgentTimeoutError", () => {
  it("builds the message from agent name and timeoutMs, and exposes both properties", () => {
    const err = new AgentTimeoutError("planner", 120000);

    expect(err.message).toBe('Agent "planner" timed out after 120000ms');
    expect(err.name).toBe("AgentTimeoutError");
    expect(err.agent).toBe("planner");
    expect(err.timeoutMs).toBe(120000);
  });
});

describe("OutputParseError", () => {
  it("sets message, name, and optional rawOutput", () => {
    const err = new OutputParseError("Could not parse JSON", "not json");

    expect(err.message).toBe("Could not parse JSON");
    expect(err.name).toBe("OutputParseError");
    expect(err.rawOutput).toBe("not json");
  });

  it("leaves rawOutput undefined when not provided", () => {
    const err = new OutputParseError("Could not parse JSON");

    expect(err.rawOutput).toBeUndefined();
  });
});

describe("StateTransitionError", () => {
  it("builds the message from fromState and event, and exposes both properties", () => {
    const err = new StateTransitionError("Todo", "APPROVE_PLAN");

    expect(err.message).toBe('No transition from state "Todo" for event "APPROVE_PLAN"');
    expect(err.name).toBe("StateTransitionError");
    expect(err.fromState).toBe("Todo");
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
          command: "claude --version",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 10 },
          authCheck: { ok: false, durationMs: 5, error: "not logged in" },
        },
        {
          runtime: "codex",
          command: "codex --version",
          binaryCheck: { ok: false, error: "not found", durationMs: 1 },
          authCheck: { ok: true, durationMs: 2 },
        },
      ],
      ...overrides,
    };
  }

  it("builds the message by listing runtimes that failed binary or auth checks", () => {
    const summary = makeSummary();
    const err = new PreflightError(summary);

    expect(err.message).toBe("Preflight failed for runtimes: claude, codex");
    expect(err.name).toBe("PreflightError");
    expect(err.result).toBe(summary);
  });

  it("lists only the runtimes that actually failed when some pass both checks", () => {
    const summary = makeSummary({
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
        {
          runtime: "codex",
          command: "codex --version",
          binaryCheck: { ok: false, durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
    });
    const err = new PreflightError(summary);

    expect(err.message).toBe("Preflight failed for runtimes: codex");
  });

  it("produces an empty failure list when all checks pass", () => {
    const summary = makeSummary({
      ok: true,
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, durationMs: 1 },
          authCheck: { ok: true, durationMs: 1 },
        },
      ],
    });
    const err = new PreflightError(summary);

    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
