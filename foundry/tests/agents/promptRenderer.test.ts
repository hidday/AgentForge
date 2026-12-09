import { describe, it, expect } from "vitest";
import { renderTemplate } from "../../src/agents/promptRenderer.js";

describe("renderTemplate", () => {
  it("substitutes a simple top-level string variable", () => {
    expect(renderTemplate("Hello {{name}}", { name: "World" })).toBe("Hello World");
  });

  it("resolves a dotted path into a nested object", () => {
    expect(renderTemplate("{{repo.name}}", { repo: { name: "foundry" } })).toBe("foundry");
  });

  it("renders numbers and booleans via toDisplayString", () => {
    expect(renderTemplate("{{count}} / {{done}}", { count: 3, done: true })).toBe("3 / true");
  });

  it("renders an empty string for null/undefined values", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", {})).toBe("[]");
  });

  it("JSON.stringifies a plain object value that isn't an array", () => {
    const result = renderTemplate("{{meta}}", { meta: { a: 1, b: "two" } });
    expect(result).toBe('{"a":1,"b":"two"}');
  });

  it("leaves the placeholder unresolved when the path traverses through a non-object value", () => {
    const result = renderTemplate("{{repo.name.extra}}", { repo: { name: "foundry" } });
    expect(result).toBe("{{repo.name.extra}}");
  });

  it("leaves the placeholder unresolved when an intermediate path segment is null", () => {
    const result = renderTemplate("{{repo.name}}", { repo: null });
    expect(result).toBe("{{repo.name}}");
  });

  it("renders array items as a numbered list when items are primitives", () => {
    const result = renderTemplate("{{items}}", { items: ["a", "b"] });
    expect(result).toBe("1. a\n2. b");
  });

  it("renders array items of objects as key-value bullet lists", () => {
    const result = renderTemplate("{{items}}", { items: [{ id: "x", title: "Y" }] });
    expect(result).toBe("  - id: x\n  - title: Y");
  });
});
