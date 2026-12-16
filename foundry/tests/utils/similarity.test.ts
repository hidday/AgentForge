import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping 3-char windows, lowercased", () => {
    expect(extractTrigrams("ABCD")).toEqual(new Set(["abc", "bcd"]));
  });

  it("strips punctuation before windowing", () => {
    expect(extractTrigrams("a-b!c")).toEqual(extractTrigrams("abc"));
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both inputs are empty (too short for any trigram)", () => {
    expect(trigramSimilarity("", "")).toBe(0);
    expect(trigramSimilarity("a", "bb")).toBe(0);
  });

  it("returns 0 when only one side is empty, since there is no overlap", () => {
    expect(trigramSimilarity("", "hello world")).toBe(0);
    expect(trigramSimilarity("hello world", "")).toBe(0);
  });

  it("returns 1 for identical non-trivial strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns a value strictly between 0 and 1 for partial overlap", () => {
    const score = trigramSimilarity("hello world", "hello there");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint non-empty strings", () => {
    expect(trigramSimilarity("abc", "xyz")).toBe(0);
  });
});

describe("scoreSkillRelevance", () => {
  const baseSkill = {
    taskCategory: "database migrations",
    skillMarkdown: "How to write a safe Postgres migration with zero downtime.",
  };

  it("scores against taskCategory and the first 200 chars of skillMarkdown", () => {
    const score = scoreSkillRelevance(baseSkill, "database migrations");
    expect(score).toBe(1);
  });

  it("also considers name and description when present", () => {
    const withNameAndDescription = {
      ...baseSkill,
      name: "db-migration-safety",
      description: "zero downtime postgres migrations",
    };

    const score = scoreSkillRelevance(withNameAndDescription, "zero downtime postgres migrations");
    expect(score).toBe(1);
  });

  it("ignores name/description when null", () => {
    const withNulls = { ...baseSkill, name: null, description: null };
    const score = scoreSkillRelevance(withNulls, "database migrations");
    expect(score).toBe(1);
  });

  it("returns 0 for an unrelated query", () => {
    const score = scoreSkillRelevance(baseSkill, "qqq zzz xxx");
    expect(score).toBe(0);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skill list", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the maximum relevance score across all skills", () => {
    const skills = [
      { taskCategory: "unrelated topic", skillMarkdown: "nothing in common here" },
      { taskCategory: "database migrations", skillMarkdown: "database migrations" },
    ];

    expect(maxNoveltyOverlap(skills, "database migrations")).toBe(1);
  });
});
