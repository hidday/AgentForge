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
  it("sets message, rule, and name, and is an instance of Error", () => {
    const err = new PolicyViolationError("file is protected", "no-protected-paths");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(PolicyViolationError);
    expect(err.message).toBe("file is protected");
    expect(err.rule).toBe("no-protected-paths");
    expect(err.name).toBe("PolicyViolationError");
  });
});

describe("PolicyError", () => {
  it("carries a fixed statusCode of 409", () => {
    const err = new PolicyError("policy check failed");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(PolicyError);
    expect(err.message).toBe("policy check failed");
    expect(err.name).toBe("PolicyError");
    expect(err.statusCode).toBe(409);
  });
});

describe("ValidationError", () => {
  it("carries a fixed statusCode of 400", () => {
    const err = new ValidationError("bad input");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(ValidationError);
    expect(err.message).toBe("bad input");
    expect(err.name).toBe("ValidationError");
    expect(err.statusCode).toBe(400);
  });
});

describe("AgentTimeoutError", () => {
  it("builds a message from the agent name and timeout, and exposes both as properties", () => {
    const err = new AgentTimeoutError("executor", 120_000);

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AgentTimeoutError);
    expect(err.message).toBe('Agent "executor" timed out after 120000ms');
    expect(err.agent).toBe("executor");
    expect(err.timeoutMs).toBe(120_000);
    expect(err.name).toBe("AgentTimeoutError");
  });
});

describe("OutputParseError", () => {
  it("stores the raw output when provided", () => {
    const err = new OutputParseError("could not find structured output", "garbage stdout");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(OutputParseError);
    expect(err.message).toBe("could not find structured output");
    expect(err.rawOutput).toBe("garbage stdout");
    expect(err.name).toBe("OutputParseError");
  });

  it("leaves rawOutput undefined when omitted", () => {
    const err = new OutputParseError("no output at all");

    expect(err.rawOutput).toBeUndefined();
    expect(err.message).toBe("no output at all");
  });
});

describe("StateTransitionError", () => {
  it("builds a message from the originating state and the rejected event", () => {
    const err = new StateTransitionError("planning", "execute");

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(StateTransitionError);
    expect(err.message).toBe('No transition from state "planning" for event "execute"');
    expect(err.fromState).toBe("planning");
    expect(err.event).toBe("execute");
    expect(err.name).toBe("StateTransitionError");
  });
});

describe("PreflightError", () => {
  function summary(overrides: Partial<PreflightSummary> = {}): PreflightSummary {
    return {
      ok: false,
      requiredRuntimes: ["claude", "codex"],
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: false, error: "not found", durationMs: 5 },
          authCheck: { ok: true, durationMs: 2 },
        },
        {
          runtime: "codex",
          command: "codex --version",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 3 },
          authCheck: { ok: false, error: "unauthenticated", durationMs: 4 },
        },
      ],
      ...overrides,
    };
  }

  it("lists every runtime that failed either its binary or auth check", () => {
    const result = summary();
    const err = new PreflightError(result);

    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(PreflightError);
    expect(err.message).toBe("Preflight failed for runtimes: claude, codex");
    expect(err.result).toBe(result);
    expect(err.name).toBe("PreflightError");
  });

  it("omits runtimes whose binary and auth checks both passed", () => {
    const result = summary({
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, version: "1.2.3", durationMs: 5 },
          authCheck: { ok: true, durationMs: 2 },
        },
        {
          runtime: "codex",
          command: "codex --version",
          binaryCheck: { ok: true, version: "1.0.0", durationMs: 3 },
          authCheck: { ok: false, error: "unauthenticated", durationMs: 4 },
        },
      ],
    });
    const err = new PreflightError(result);

    expect(err.message).toBe("Preflight failed for runtimes: codex");
  });

  it("produces an empty runtime list in the message when nothing failed", () => {
    const result = summary({
      results: [
        {
          runtime: "claude",
          command: "claude --version",
          binaryCheck: { ok: true, version: "1.2.3", durationMs: 5 },
          authCheck: { ok: true, durationMs: 2 },
        },
      ],
    });
    const err = new PreflightError(result);

    expect(err.message).toBe("Preflight failed for runtimes: ");
  });
});
