import { describe, it, expect } from "vitest";
import { parseClaudeOutput } from "./parseClaudeOutput.ts";

describe("parseClaudeOutput extra2 coverage", () => {
  it("produces no blocks for a line that parses to a non-null, non-array, non-object JSON value", () => {
    expect(parseClaudeOutput("true")).toEqual([]);
    expect(parseClaudeOutput("42")).toEqual([]);
  });

  it("ignores a top-level tool_use_result that is neither a string nor an object", () => {
    expect(parseClaudeOutput(JSON.stringify({ tool_use_result: 42 }))).toEqual([]);
  });

  it("ignores a content_block_start whose content_block is not a tool_use block", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "text", text: "hi" },
    });
    expect(parseClaudeOutput(line)).toEqual([]);
  });

  it("skips non-object items inside a content array and keeps processing the rest", () => {
    const line = JSON.stringify({
      content: ["a bare string item", { type: "text", text: "real text" }],
    });
    expect(parseClaudeOutput(line)).toEqual([{ type: "text", content: "real text" }]);
  });

  it("JSON-stringifies a tool_result whose content is an object", () => {
    const line = JSON.stringify([
      { type: "tool_result", content: { stdout: "ok" }, is_error: false },
    ]);
    const result = parseClaudeOutput(line);
    expect(result).toEqual([
      { type: "tool_result", content: JSON.stringify({ stdout: "ok" }), isError: false },
    ]);
  });

  it("stringifies a tool_result whose content is neither a string nor an object (e.g. a number)", () => {
    const line = JSON.stringify([{ type: "tool_result", content: 7, is_error: false }]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_result", content: "7", isError: false },
    ]);
  });

  it("formats tool_use input via the 'path' field when present", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "Read", input: { path: "/tmp/file.txt" } },
    });
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "/tmp/file.txt", toolName: "Read" },
    ]);
  });

  it("truncates a long string 'content' field in tool_use input past 200 characters", () => {
    const longContent = "x".repeat(250);
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "Write", input: { content: longContent } },
    });
    const [block] = parseClaudeOutput(line);
    expect(block.content).toBe("x".repeat(200) + "…");
  });

  it("truncates the JSON-stringified summary of an unrecognized tool_use input past 200 characters", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "Weird", input: { foo: "y".repeat(250) } },
    });
    const [block] = parseClaudeOutput(line);
    expect(block.content.endsWith("…")).toBe(true);
    expect(block.content.length).toBe(201);
  });

  it("skips a content-array item whose type is neither text, tool_use, nor tool_result", () => {
    const line = JSON.stringify([
      { type: "thinking", text: "internal reasoning" },
      { type: "text", text: "visible text" },
    ]);
    expect(parseClaudeOutput(line)).toEqual([{ type: "text", content: "visible text" }]);
  });

  it("falls back to an empty string for a tool_result with no content field at all", () => {
    const line = JSON.stringify([{ type: "tool_result", is_error: false }]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_result", content: "", isError: false },
    ]);
  });

  it("returns a short string 'content' field in tool_use input unmodified (no truncation)", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "Write", input: { content: "short content" } },
    });
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "short content", toolName: "Write" },
    ]);
  });

  it("returns an empty string for tool_use input that is not an object", () => {
    const line = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "NoInput", input: "not-an-object" },
    });
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "", toolName: "NoInput" },
    ]);
  });
});
