import { describe, it, expect } from "vitest";
import { resolveAgentModel } from "../../src/config/agentModels.js";
import type { Env } from "../../src/config/env.js";
import type { Stage } from "../../src/schemas/cliProtocol.js";

const env = {
  CLAUDE_CODE_MODEL: "claude-fable-5",
  CLAUDE_CODE_MODEL_RESEARCH: "claude-opus-4-8",
  CODEX_MODEL: "gpt-5.6-sol",
} as Env;

describe("resolveAgentModel - defensive exhaustiveness check", () => {
  it("throws a descriptive error if a stage maps to an unknown tier", () => {
    // STAGE_TIERS is keyed by the known Stage union; a stage absent from the
    // map (e.g. one added later without updating STAGE_TIERS) exercises the
    // switch's `default` branch, which is otherwise unreachable for any
    // value in the current Stage type.
    expect(() => resolveAgentModel("not-a-real-stage" as Stage, env)).toThrow(
      /Unknown agent model tier/,
    );
  });
});
