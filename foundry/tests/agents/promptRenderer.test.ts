import { describe, it, expect } from "vitest";
import { renderTemplate } from "../../src/agents/promptRenderer.js";

describe("renderTemplate", () => {
  it("replaces a simple top-level variable with its string value", () => {
    const result = renderTemplate("Hello {{name}}!", { name: "World" });
    expect(result).toBe("Hello World!");
  });

  it("resolves a nested dotted path", () => {
    const result = renderTemplate("{{repo.name}}", { repo: { name: "test-repo" } });
    expect(result).toBe("test-repo");
  });

  it("renders numbers and booleans via String()", () => {
    const result = renderTemplate("{{count}} {{flag}}", { count: 3, flag: true });
    expect(result).toBe("3 true");
  });

  it("renders null and undefined values as an empty string", () => {
    const result = renderTemplate("[{{missing}}][{{nullVal}}]", {
      missing: undefined,
      nullVal: null,
    });
    expect(result).toBe("[][]");
  });

  it("JSON-stringifies a plain object value that is not an array", () => {
    const result = renderTemplate("{{config}}", { config: { a: 1, b: "two" } });
    expect(result).toBe(JSON.stringify({ a: 1, b: "two" }));
  });

  it("renders an array of primitives as a numbered list", () => {
    const result = renderTemplate("{{items}}", { items: ["a", "b"] });
    expect(result).toBe("1. a\n2. b");
  });

  it("renders an array of objects as per-item key/value bullet lines", () => {
    const result = renderTemplate("{{items}}", {
      items: [{ id: "s1", title: "Step 1" }],
    });
    expect(result).toBe("  - id: s1\n  - title: Step 1");
  });

  it("leaves the placeholder untouched when an intermediate path segment is null", () => {
    const result = renderTemplate("{{a.b.c}}", { a: { b: null } });
    expect(result).toBe("{{a.b.c}}");
  });

  it("leaves the placeholder untouched when an intermediate path segment is a primitive", () => {
    const result = renderTemplate("{{a.b.c}}", { a: { b: "not-an-object" } });
    expect(result).toBe("{{a.b.c}}");
  });

  it("trims whitespace inside the placeholder braces", () => {
    const result = renderTemplate("{{ name }}", { name: "Trimmed" });
    expect(result).toBe("Trimmed");
  });
});
