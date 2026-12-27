import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping 3-character windows", () => {
    expect(extractTrigrams("abcd")).toEqual(new Set(["abc", "bcd"]));
  });

  it("lowercases input before extracting", () => {
    expect(extractTrigrams("ABC")).toEqual(new Set(["abc"]));
  });

  it("strips punctuation but keeps whitespace", () => {
    expect(extractTrigrams("a-b!c")).toEqual(extractTrigrams("abc"));
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab")).toEqual(new Set());
    expect(extractTrigrams("")).toEqual(new Set());
  });
});

describe("trigramSimilarity", () => {
  it("returns 1 for identical non-empty strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns 0 for completely different strings with no shared trigrams", () => {
    expect(trigramSimilarity("abcdef", "xyz123")).toBe(0);
  });

  it("returns 0 when both strings are empty", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when both strings normalize to fewer than 3 characters", () => {
    expect(trigramSimilarity("a!", "b?")).toBe(0);
  });

  it("returns 0 when one string is empty and the other is not", () => {
    expect(trigramSimilarity("", "non-empty string")).toBe(0);
  });

  it("returns a value strictly between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("add request validation", "add response validation");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("is symmetric", () => {
    const a = "add request validation middleware";
    const b = "add response caching layer";
    expect(trigramSimilarity(a, b)).toBe(trigramSimilarity(b, a));
  });
});

describe("scoreSkillRelevance", () => {
  const baseSkill = {
    taskCategory: "api validation",
    skillMarkdown: "# Request validation\nUse Zod schemas to validate incoming requests.",
  };

  it("scores using only taskCategory and skillMarkdown when name/description are absent", () => {
    const score = scoreSkillRelevance(baseSkill, "api validation");
    expect(score).toBe(1);
  });

  it("includes the name (with hyphens replaced by spaces) when present", () => {
    const skill = { ...baseSkill, name: "api-validation" };
    const score = scoreSkillRelevance(skill, "api validation");
    expect(score).toBe(1);
  });

  it("includes the description when present", () => {
    const skill = {
      ...baseSkill,
      taskCategory: "unrelated",
      skillMarkdown: "totally different content here",
      description: "api validation",
    };
    const score = scoreSkillRelevance(skill, "api validation");
    expect(score).toBe(1);
  });

  it("ignores name/description when they are null", () => {
    const skill = { ...baseSkill, name: null, description: null };
    expect(scoreSkillRelevance(skill, "api validation")).toBe(
      scoreSkillRelevance(baseSkill, "api validation"),
    );
  });

  it("returns the max score across all available fields", () => {
    const skill = {
      taskCategory: "zzz no match",
      skillMarkdown: "zzz no match either, padded out past two hundred characters so slicing has no effect on the comparison at all zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz zzz",
      name: "api-validation",
      description: "zzz no match",
    };
    const score = scoreSkillRelevance(skill, "api validation");
    expect(score).toBe(1);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty list of existing skills", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the highest relevance score among existing skills", () => {
    const skills = [
      { taskCategory: "unrelated topic", skillMarkdown: "nothing in common here at all" },
      { taskCategory: "api validation", skillMarkdown: "validate requests with zod schemas" },
    ];
    expect(maxNoveltyOverlap(skills, "api validation")).toBe(1);
  });
});
