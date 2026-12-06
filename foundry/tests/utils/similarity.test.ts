import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping 3-character sequences from a lowercase string", () => {
    expect(extractTrigrams("abcd")).toEqual(new Set(["abc", "bcd"]));
  });

  it("lowercases input and strips punctuation before extracting", () => {
    // "A-B!" normalizes to "ab " (punctuation stripped, lowercased), which is
    // still too short to form a trigram.
    expect(extractTrigrams("A-B!")).toEqual(new Set());
    expect(extractTrigrams("ABC-def")).toEqual(extractTrigrams("abcdef"));
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab")).toEqual(new Set());
    expect(extractTrigrams("")).toEqual(new Set());
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both strings are empty (both trigram sets empty)", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when both strings are too short to form any trigram", () => {
    expect(trigramSimilarity("a", "bc")).toBe(0);
  });

  it("returns 1 for identical non-empty strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns a value strictly between 0 and 1 for partially-overlapping strings", () => {
    const score = trigramSimilarity("hello world", "hello there");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint non-empty strings (no shared trigrams)", () => {
    expect(trigramSimilarity("aaa", "zzz")).toBe(0);
  });

  it("is case-insensitive and ignores punctuation", () => {
    expect(trigramSimilarity("Hello, World!", "hello world")).toBe(1);
  });
});

describe("scoreSkillRelevance", () => {
  const baseSkill = {
    taskCategory: "deployment automation",
    skillMarkdown: "# Deploy\nSteps to deploy the service to production.",
  };

  it("scores against taskCategory and skillMarkdown when name/description are absent", () => {
    const score = scoreSkillRelevance(baseSkill, "deployment automation");
    expect(score).toBe(1);
  });

  it("includes the name in scoring when present, replacing hyphens with spaces", () => {
    const score = scoreSkillRelevance(
      { ...baseSkill, name: "deployment-automation" },
      "deployment automation",
    );
    expect(score).toBe(1);
  });

  it("includes the description in scoring when present", () => {
    const score = scoreSkillRelevance(
      { ...baseSkill, description: "deployment automation" },
      "deployment automation",
    );
    expect(score).toBe(1);
  });

  it("returns the max score across all available fields, not an average", () => {
    const score = scoreSkillRelevance(
      {
        taskCategory: "completely unrelated",
        skillMarkdown: "nothing in common here at all",
        name: "deployment-automation",
        description: "still unrelated",
      },
      "deployment automation",
    );
    expect(score).toBe(1);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the max relevance score across all existing skills", () => {
    const skills = [
      { taskCategory: "totally unrelated topic", skillMarkdown: "nothing matches" },
      { taskCategory: "deployment automation", skillMarkdown: "deploy the service" },
    ];
    const score = maxNoveltyOverlap(skills, "deployment automation");
    expect(score).toBe(1);
  });
});
