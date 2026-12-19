import { describe, it, expect } from "vitest";
import { loadPromptTemplate, renderTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("reads a known prompt template file and returns non-empty text", () => {
    const content = loadPromptTemplate("reviewer.system.md");
    expect(typeof content).toBe("string");
    expect(content.length).toBeGreaterThan(0);
  });

  it("throws when the template file does not exist", () => {
    expect(() => loadPromptTemplate("does-not-exist.md")).toThrow();
  });
});

describe("renderTemplate", () => {
  it("substitutes a simple top-level string variable", () => {
    expect(renderTemplate("Hello {{name}}", { name: "World" })).toBe("Hello World");
  });

  it("substitutes a nested path variable", () => {
    expect(renderTemplate("{{repo.name}}", { repo: { name: "acme/backend" } })).toBe(
      "acme/backend",
    );
  });

  it("renders numbers and booleans via toDisplayString", () => {
    expect(renderTemplate("{{count}} {{flag}}", { count: 3, flag: true })).toBe("3 true");
  });

  it("renders null/undefined values as an empty string", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", { missing: undefined })).toBe("[]");
  });

  it("JSON-stringifies a plain object value that isn't an array", () => {
    const result = renderTemplate("{{obj}}", { obj: { a: 1, b: "x" } });
    expect(result).toBe(JSON.stringify({ a: 1, b: "x" }));
  });

  it("renders an array of primitives as a numbered list", () => {
    const result = renderTemplate("{{items}}", { items: ["a", "b"] });
    expect(result).toBe("1. a\n2. b");
  });

  it("renders an array of objects as bulleted key/value lines", () => {
    const result = renderTemplate("{{items}}", {
      items: [{ id: "s1", title: "Step 1" }],
    });
    expect(result).toBe("  - id: s1\n  - title: Step 1");
  });

  it("JSON-stringifies non-primitive values nested inside an array item", () => {
    const result = renderTemplate("{{items}}", {
      items: [{ id: "s1", nested: { x: 1 } }],
    });
    expect(result).toBe(`  - id: s1\n  - nested: ${JSON.stringify({ x: 1 })}`);
  });

  it("leaves the placeholder untouched when an intermediate path segment is null", () => {
    const result = renderTemplate("{{a.b}}", { a: null });
    expect(result).toBe("{{a.b}}");
  });

  it("leaves the placeholder untouched when an intermediate path segment is a primitive", () => {
    const result = renderTemplate("{{a.b}}", { a: "not an object" });
    expect(result).toBe("{{a.b}}");
  });

  it("leaves the placeholder untouched when the top-level key is entirely missing", () => {
    const result = renderTemplate("{{missing.path}}", {});
    expect(result).toBe("{{missing.path}}");
  });

  it("renders multiple placeholders in the same template", () => {
    const result = renderTemplate("{{a}} and {{b}}", { a: "foo", b: "bar" });
    expect(result).toBe("foo and bar");
  });
});
