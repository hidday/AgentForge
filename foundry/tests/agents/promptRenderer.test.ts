import { describe, it, expect } from "vitest";
import { loadPromptTemplate, renderTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("loads a real prompt template file from src/prompts", () => {
    const content = loadPromptTemplate("reviewer.system.md");
    expect(typeof content).toBe("string");
    expect(content.length).toBeGreaterThan(0);
  });

  it("throws when the template file does not exist", () => {
    expect(() => loadPromptTemplate("does-not-exist.md")).toThrow();
  });
});

describe("renderTemplate", () => {
  it("substitutes a simple top-level variable", () => {
    expect(renderTemplate("Hello {{name}}!", { name: "World" })).toBe("Hello World!");
  });

  it("substitutes a nested path", () => {
    expect(renderTemplate("{{repo.name}}", { repo: { name: "acme" } })).toBe("acme");
  });

  it("leaves the placeholder untouched when the path resolves through a non-object", () => {
    expect(renderTemplate("{{repo.name.deeper}}", { repo: { name: "acme" } })).toBe(
      "{{repo.name.deeper}}",
    );
  });

  it("leaves the placeholder untouched when the top-level value is missing", () => {
    expect(renderTemplate("{{missing.path}}", {})).toBe("{{missing.path}}");
  });

  it("renders numbers and booleans as their string form", () => {
    expect(renderTemplate("{{count}}", { count: 3 })).toBe("3");
    expect(renderTemplate("{{flag}}", { flag: true })).toBe("true");
  });

  it("renders null/undefined as an empty string", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", { missing: undefined })).toBe("[]");
  });

  it("JSON-stringifies a plain object value", () => {
    expect(renderTemplate("{{obj}}", { obj: { a: 1 } })).toBe('{"a":1}');
  });

  it("renders an array of primitives as a numbered list", () => {
    expect(renderTemplate("{{items}}", { items: ["a", "b"] })).toBe("1. a\n2. b");
  });

  it("renders an array of objects as nested key/value bullet lines", () => {
    const result = renderTemplate("{{items}}", { items: [{ id: "s1", title: "Step 1" }] });
    expect(result).toBe("  - id: s1\n  - title: Step 1");
  });

  it("renders an empty array as an empty string", () => {
    expect(renderTemplate("[{{items}}]", { items: [] })).toBe("[]");
  });

  it("substitutes multiple placeholders independently", () => {
    expect(renderTemplate("{{a}} and {{b}}", { a: "x", b: "y" })).toBe("x and y");
  });
});
