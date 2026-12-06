import { describe, it, expect } from "vitest";
import { renderTemplate, loadPromptTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("loads a real prompt template file from src/prompts as a non-empty string", () => {
    const template = loadPromptTemplate("reviewer.system.md");
    expect(typeof template).toBe("string");
    expect(template.length).toBeGreaterThan(0);
  });
});

describe("renderTemplate", () => {
  it("substitutes a simple string variable", () => {
    const result = renderTemplate("Hello {{name}}!", { name: "World" });
    expect(result).toBe("Hello World!");
  });

  it("substitutes a nested path variable", () => {
    const result = renderTemplate("Repo: {{repo.name}}", { repo: { name: "test-repo" } });
    expect(result).toBe("Repo: test-repo");
  });

  it("renders numbers and booleans as their string form", () => {
    const result = renderTemplate("n={{n}} b={{b}}", { n: 42, b: true });
    expect(result).toBe("n=42 b=true");
  });

  it("renders null and undefined values as an empty string", () => {
    const result = renderTemplate("[{{a}}][{{b}}]", { a: null, b: undefined });
    expect(result).toBe("[][]");
  });

  it("JSON-stringifies a plain object value that reaches toDisplayString's fallback", () => {
    const result = renderTemplate("{{meta}}", { meta: { foo: "bar", n: 1 } });
    expect(result).toBe('{"foo":"bar","n":1}');
  });

  it("renders an array of primitives as a numbered list", () => {
    const result = renderTemplate("{{items}}", { items: ["first", "second"] });
    expect(result).toBe("1. first\n2. second");
  });

  it("renders an array of objects as bulleted key/value blocks, JSON-stringifying nested object values", () => {
    const result = renderTemplate("{{rows}}", {
      rows: [{ id: "a", meta: { nested: true } }],
    });
    expect(result).toBe('  - id: a\n  - meta: {"nested":true}');
  });

  it("leaves the placeholder literally unresolved when an intermediate path segment is not an object", () => {
    const result = renderTemplate("{{a.b.c}}", { a: "just a string" });
    expect(result).toBe("{{a.b.c}}");
  });

  it("leaves the placeholder literally unresolved when an intermediate path segment is null", () => {
    const result = renderTemplate("{{a.b}}", { a: null });
    expect(result).toBe("{{a.b}}");
  });

  it("leaves the placeholder literally unresolved when the whole vars object is traversed past a missing key", () => {
    const result = renderTemplate("before {{missing.deep.path}} after", { other: "value" });
    expect(result).toBe("before {{missing.deep.path}} after");
  });
});
