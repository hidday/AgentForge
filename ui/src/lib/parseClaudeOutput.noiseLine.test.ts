import { describe, it, expect } from "vitest";
import { parseClaudeOutput } from "./parseClaudeOutput.ts";

describe("parseClaudeOutput - stop_reason/stop_sequence noise without other metadata markers", () => {
  it("filters a partial line that only matches the stop_reason/stop_sequence null pattern", () => {
    // Deliberately excludes input_tokens/output_tokens/etc and parent_tool_use_id/session_id,
    // so only the dedicated stop_reason+stop_sequence null check can classify this as noise.
    const fragment = '{"foo":"bar","stop_reason":null,"stop_sequence":null';
    expect(parseClaudeOutput(fragment)).toEqual([]);
  });

  it("does NOT filter a line with stop_reason:null but no stop_sequence:null", () => {
    const fragment = '{"foo":"bar","stop_reason":null';
    expect(parseClaudeOutput(fragment)).toEqual([{ type: "raw", content: fragment }]);
  });
});
