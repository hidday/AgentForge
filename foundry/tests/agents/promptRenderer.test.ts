import { describe, it, expect } from "vitest";
import { loadPromptTemplate, renderTemplate } from "../../src/agents/promptRenderer.js";

describe("loadPromptTemplate", () => {
  it("loads a real prompt template file from the prompts directory", () => {
    const content = loadPromptTemplate("executor.system.md");
    expect(typeof content).toBe("string");
    expect(content.length).toBeGreaterThan(0);
  });

  it("throws when the template file does not exist", () => {
    expect(() => loadPromptTemplate("does-not-exist.md")).toThrow();
  });
});

describe("renderTemplate", () => {
  it("substitutes simple string and primitive values", () => {
    const result = renderTemplate("Hello {{name}}, you are {{age}} and active: {{active}}", {
      name: "World",
      age: 30,
      active: true,
    });
    expect(result).toBe("Hello World, you are 30 and active: true");
  });

  it("renders null and undefined values as an empty string", () => {
    expect(renderTemplate("[{{missing}}][{{isNull}}]", { isNull: null })).toBe("[][]");
  });

  it("resolves nested dotted paths", () => {
    const result = renderTemplate("{{repo.name}}", { repo: { name: "my-repo" } });
    expect(result).toBe("my-repo");
  });

  it("leaves the placeholder unresolved when a path segment is not an object", () => {
    const result = renderTemplate("{{repo.name.deep}}", { repo: { name: "my-repo" } });
    expect(result).toBe("{{repo.name.deep}}");
  });

  it("leaves the placeholder unresolved when the path points through a primitive root", () => {
    const result = renderTemplate("{{issue.title}}", { issue: "not-an-object" });
    expect(result).toBe("{{issue.title}}");
  });

  it("renders a plain-value array as a numbered list", () => {
    const result = renderTemplate("{{items}}", { items: ["a", "b", "c"] });
    expect(result).toBe("1. a\n2. b\n3. c");
  });

  it("renders an array of objects as bulleted key:value lines per item", () => {
    const result = renderTemplate("{{steps}}", {
      steps: [
        { id: "s1", title: "Step one" },
        { id: "s2", title: "Step two" },
      ],
    });
    expect(result).toBe("  - id: s1\n  - title: Step one\n  - id: s2\n  - title: Step two");
  });

  it("JSON-stringifies an object value that is not an array", () => {
    const result = renderTemplate("{{repo}}", { repo: { name: "my-repo", priority: 1 } });
    expect(result).toBe(JSON.stringify({ name: "my-repo", priority: 1 }));
  });

  it("trims whitespace inside the placeholder before resolving", () => {
    const result = renderTemplate("{{ name }}", { name: "World" });
    expect(result).toBe("World");
  });
});
