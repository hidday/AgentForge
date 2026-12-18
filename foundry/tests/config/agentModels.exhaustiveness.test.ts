import { describe, it, expect } from "vitest";
import { resolveAgentModel } from "../../src/config/agentModels.js";
import type { Env } from "../../src/config/env.js";
import type { Stage } from "../../src/schemas/cliProtocol.js";

const env = {
  CLAUDE_CODE_MODEL: "claude-fable-5",
  CLAUDE_CODE_MODEL_RESEARCH: "claude-opus-4-8",
  CODEX_MODEL: "gpt-5.6-sol",
} as Env;

describe("resolveAgentModel exhaustiveness guard", () => {
  it("throws for a stage that doesn't map to any known tier (defensive runtime guard)", () => {
    // A genuinely unknown stage can only happen if the Stage union and STAGE_TIERS
    // ever fall out of sync at runtime (e.g. a bad cast); simulate that here.
    const bogusStage = "totally-unknown-stage" as Stage;
    expect(() => resolveAgentModel(bogusStage, env)).toThrow(/Unknown agent model tier/);
  });
});
