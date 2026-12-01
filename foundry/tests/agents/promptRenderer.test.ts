import { describe, it, expect } from "vitest";
import { renderTemplate, loadPromptTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("reads a real prompt template file from the prompts directory", () => {
    const content = loadPromptTemplate("planner.system.md");
    expect(typeof content).toBe("string");
    expect(content.length).toBeGreaterThan(0);
  });
});

describe("renderTemplate", () => {
  it("substitutes a simple top-level string variable", () => {
    expect(renderTemplate("Hello {{name}}!", { name: "World" })).toBe("Hello World!");
  });

  it("substitutes a nested dotted-path variable", () => {
    expect(renderTemplate("{{repo.name}}", { repo: { name: "acme/repo" } })).toBe("acme/repo");
  });

  it("renders numbers and booleans via String()", () => {
    expect(renderTemplate("{{count}}", { count: 42 })).toBe("42");
    expect(renderTemplate("{{flag}}", { flag: true })).toBe("true");
    expect(renderTemplate("{{flag}}", { flag: false })).toBe("false");
  });

  it("renders null/undefined values as an empty string", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", { missing: undefined })).toBe("[]");
  });

  it("falls back to JSON.stringify for a plain object value", () => {
    expect(renderTemplate("{{obj}}", { obj: { a: 1 } })).toBe('{"a":1}');
  });

  it("leaves the placeholder untouched when an intermediate key resolves to a non-object", () => {
    expect(renderTemplate("{{a.b.c}}", { a: { b: "not an object" } })).toBe("{{a.b.c}}");
  });

  it("leaves the placeholder untouched when the top-level key path resolves through a primitive", () => {
    expect(renderTemplate("{{a.b}}", { a: "just a string" })).toBe("{{a.b}}");
  });

  it("renders a numbered list for an array of primitive values", () => {
    expect(renderTemplate("{{items}}", { items: ["a", "b"] })).toBe("1. a\n2. b");
  });

  it("renders an array of objects as bulleted key/value lines", () => {
    const result = renderTemplate("{{items}}", { items: [{ id: "x1", name: "First" }] });
    expect(result).toBe("  - id: x1\n  - name: First");
  });

  it("stringifies a nested object value within an array-of-objects entry", () => {
    const result = renderTemplate("{{items}}", {
      items: [{ id: "x1", nested: { inner: "v" } }],
    });
    expect(result).toBe('  - id: x1\n  - nested: {"inner":"v"}');
  });

  it("renders an empty array as an empty string", () => {
    expect(renderTemplate("[{{items}}]", { items: [] })).toBe("[]");
  });

  it("replaces multiple distinct placeholders in one template", () => {
    expect(renderTemplate("{{a}} and {{b}}", { a: "1", b: "2" })).toBe("1 and 2");
  });
});
