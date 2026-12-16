import { describe, it, expect } from "vitest";
import { loadPromptTemplate, renderTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("loads an existing template file's contents from src/prompts", () => {
    const content = loadPromptTemplate("planner.system.md");
    expect(typeof content).toBe("string");
    expect(content.length).toBeGreaterThan(0);
  });

  it("throws when the template file does not exist", () => {
    expect(() => loadPromptTemplate("does-not-exist.md")).toThrow();
  });
});

describe("renderTemplate", () => {
  it("substitutes a simple top-level string variable", () => {
    const result = renderTemplate("Hello {{name}}!", { name: "World" });
    expect(result).toBe("Hello World!");
  });

  it("substitutes nested object paths like {{a.b}}", () => {
    const result = renderTemplate("{{issue.title}}", { issue: { title: "Fix bug" } });
    expect(result).toBe("Fix bug");
  });

  it("renders numbers and booleans via toDisplayString", () => {
    expect(renderTemplate("{{count}}", { count: 42 })).toBe("42");
    expect(renderTemplate("{{flag}}", { flag: true })).toBe("true");
  });

  it("renders null/undefined values as an empty string", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", { missing: undefined })).toBe("[]");
  });

  it("falls back to JSON.stringify for a plain object value (toDisplayString fallback)", () => {
    const result = renderTemplate("{{repo}}", { repo: { name: "test-repo", stars: 5 } });
    expect(result).toBe(JSON.stringify({ name: "test-repo", stars: 5 }));
  });

  it("renders an array of primitives as a numbered list", () => {
    const result = renderTemplate("{{items}}", { items: ["a", "b"] });
    expect(result).toBe("1. a\n2. b");
  });

  it("renders an array of objects as bulleted key: value lines", () => {
    const result = renderTemplate("{{items}}", { items: [{ id: "s1", title: "Step 1" }] });
    expect(result).toBe("  - id: s1\n  - title: Step 1");
  });

  it("leaves the placeholder untouched when an intermediate path segment resolves to a non-object", () => {
    // "title" resolves to a string, so the next segment ("extra") cannot be
    // traversed into — the original {{...}} placeholder is left in place.
    const result = renderTemplate("{{issue.title.extra}}", { issue: { title: "Fix bug" } });
    expect(result).toBe("{{issue.title.extra}}");
  });

  it("leaves the placeholder untouched when the root path segment is missing entirely", () => {
    const result = renderTemplate("{{missing.deep.path}}", {});
    expect(result).toBe("{{missing.deep.path}}");
  });
});
