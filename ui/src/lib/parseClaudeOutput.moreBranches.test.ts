import { describe, it, expect } from "vitest";
import { parseClaudeOutput } from "./parseClaudeOutput.ts";

describe("parseClaudeOutput - top-level object handling edge cases", () => {
  it("produces no blocks for a parsed value that is neither an array nor a non-null object (e.g. a bare number)", () => {
    expect(parseClaudeOutput("42")).toEqual([]);
  });

  it("produces no block for a tool_use_result that is neither a string nor an object (e.g. null)", () => {
    const line = JSON.stringify({ tool_use_result: null });
    expect(parseClaudeOutput(line)).toEqual([]);
  });

  it("ignores a content_block_start event whose content_block is not a tool_use", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "text", text: "" },
    });
    expect(parseClaudeOutput(line)).toEqual([]);
  });

  it("ignores a content array entry whose type is not text/tool_use/tool_result", () => {
    const line = JSON.stringify([{ type: "thinking", thinking: "internal reasoning" }]);
    expect(parseClaudeOutput(line)).toEqual([]);
  });
});
