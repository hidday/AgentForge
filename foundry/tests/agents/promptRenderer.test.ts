import { describe, it, expect } from "vitest";
import { loadPromptTemplate, renderTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("reads a real prompt template file from src/prompts", () => {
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
    expect(renderTemplate("Hello {{name}}!", { name: "World" })).toBe("Hello World!");
  });

  it("substitutes a nested dotted-path variable", () => {
    expect(renderTemplate("{{issue.title}}", { issue: { title: "Fix bug" } })).toBe("Fix bug");
  });

  it("renders numbers and booleans via String()", () => {
    expect(renderTemplate("{{count}} {{flag}}", { count: 3, flag: true })).toBe("3 true");
  });

  it("renders null/undefined as an empty string", () => {
    expect(renderTemplate("[{{missing}}]", { missing: null })).toBe("[]");
    expect(renderTemplate("[{{missing}}]", { missing: undefined })).toBe("[]");
  });

  it("JSON-stringifies a plain object leaf value that isn't an array", () => {
    const result = renderTemplate("{{meta}}", { meta: { a: 1, b: "x" } });
    expect(result).toBe(JSON.stringify({ a: 1, b: "x" }));
  });

  it("leaves the placeholder unchanged when an intermediate path segment is not an object (e.g. a primitive)", () => {
    expect(renderTemplate("{{issue.title.nested}}", { issue: { title: "Fix bug" } })).toBe(
      "{{issue.title.nested}}",
    );
  });

  it("leaves the placeholder unchanged when an intermediate path segment is null", () => {
    expect(renderTemplate("{{a.b.c}}", { a: { b: null } })).toBe("{{a.b.c}}");
  });

  it("renders an array of primitives as a numbered list", () => {
    expect(renderTemplate("{{items}}", { items: ["one", "two"] })).toBe("1. one\n2. two");
  });

  it("renders an array of objects as per-item key: value bullet lines", () => {
    const result = renderTemplate("{{steps}}", {
      steps: [{ id: "s1", title: "Step 1" }],
    });
    expect(result).toBe("  - id: s1\n  - title: Step 1");
  });

  it("JSON-stringifies a nested object/array value inside an object-item's field", () => {
    const result = renderTemplate("{{rows}}", {
      rows: [{ id: "r1", tags: ["a", "b"] }],
    });
    expect(result).toBe(`  - id: r1\n  - tags: ${JSON.stringify(["a", "b"])}`);
  });

  it("renders an empty array as an empty string", () => {
    expect(renderTemplate("[{{items}}]", { items: [] })).toBe("[]");
  });

  it("substitutes multiple distinct placeholders in one template", () => {
    const result = renderTemplate("{{a}} and {{b}}", { a: "x", b: "y" });
    expect(result).toBe("x and y");
  });
});
