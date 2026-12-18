import { describe, it, expect } from "vitest";
import { parseClaudeOutput } from "./parseClaudeOutput.ts";

describe("parseClaudeOutput - extractFromContentArray edge cases", () => {
  it("skips non-object entries in a content array", () => {
    const line = JSON.stringify([
      "a plain string entry",
      null,
      { type: "text", text: "real content" },
    ]);
    expect(parseClaudeOutput(line)).toEqual([{ type: "text", content: "real content" }]);
  });

  it("JSON-stringifies an object tool_result content", () => {
    const line = JSON.stringify([
      { type: "tool_result", content: { files: ["a.ts"] }, is_error: false },
    ]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_result", content: JSON.stringify({ files: ["a.ts"] }), isError: false },
    ]);
  });

  it("stringifies a non-string, non-object tool_result content (e.g. a number)", () => {
    const line = JSON.stringify([{ type: "tool_result", content: 42, is_error: false }]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_result", content: "42", isError: false },
    ]);
  });

  it("defaults tool_result content to an empty string when content is missing entirely", () => {
    const line = JSON.stringify([{ type: "tool_result", is_error: false }]);
    expect(parseClaudeOutput(line)).toEqual([{ type: "tool_result", content: "", isError: false }]);
  });
});

describe("parseClaudeOutput - formatToolInput edge cases", () => {
  it("renders an empty string for a tool_use with no input object", () => {
    const line = JSON.stringify([{ type: "tool_use", name: "NoInputTool" }]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "", toolName: "NoInputTool" },
    ]);
  });

  it("uses the 'path' field when command/file_path are absent", () => {
    const line = JSON.stringify([
      { type: "tool_use", name: "Glob", input: { path: "/src" } },
    ]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "/src", toolName: "Glob" },
    ]);
  });

  it("truncates a long string 'content' input field at 200 chars with an ellipsis", () => {
    const longContent = "x".repeat(250);
    const line = JSON.stringify([
      { type: "tool_use", name: "Write", input: { content: longContent } },
    ]);
    const [block] = parseClaudeOutput(line);
    expect(block!.content).toBe("x".repeat(200) + "…");
  });

  it("does not truncate a short string 'content' input field", () => {
    const line = JSON.stringify([
      { type: "tool_use", name: "Write", input: { content: "short" } },
    ]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: "short", toolName: "Write" },
    ]);
  });

  it("truncates a long JSON-summarized input (no recognized field) at 200 chars", () => {
    const line = JSON.stringify([
      { type: "tool_use", name: "Mystery", input: { aVeryLongUnrecognizedField: "y".repeat(250) } },
    ]);
    const [block] = parseClaudeOutput(line);
    expect(block!.content.endsWith("…")).toBe(true);
    expect(block!.content.length).toBe(201);
  });

  it("does not truncate a short JSON-summarized input", () => {
    const line = JSON.stringify([
      { type: "tool_use", name: "Mystery", input: { small: 1 } },
    ]);
    expect(parseClaudeOutput(line)).toEqual([
      { type: "tool_use", content: JSON.stringify({ small: 1 }), toolName: "Mystery" },
    ]);
  });
});
