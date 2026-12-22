import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping lowercase trigrams and strips punctuation", () => {
    const trigrams = extractTrigrams("Hi, there!");
    // Lowercased and punctuation-stripped: "hi there" -> overlapping windows
    // "hi ", "i t", " th", "the", "her", "ere".
    expect(trigrams.has("the")).toBe(true);
    expect(trigrams.has("her")).toBe(true);
    expect(trigrams.has(",")).toBe(false);
    expect([...trigrams].some((t) => t.includes(","))).toBe(false);
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 1 for identical non-trivial strings", () => {
    expect(trigramSimilarity("database migration", "database migration")).toBe(1);
  });

  it("returns 0 when both inputs are too short to produce any trigrams", () => {
    expect(trigramSimilarity("ab", "cd")).toBe(0);
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns a value in (0, 1) for partially overlapping text", () => {
    const score = trigramSimilarity("database migration tooling", "database backup tooling");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint trigram sets", () => {
    const score = trigramSimilarity("abcdef", "xyz123");
    expect(score).toBe(0);
  });
});

describe("scoreSkillRelevance", () => {
  it("scores against taskCategory and skillMarkdown, taking the max", () => {
    const skill = {
      taskCategory: "database migration",
      skillMarkdown: "Use Prisma migrate for schema changes.",
    };
    const score = scoreSkillRelevance(skill, "database migration");
    expect(score).toBe(1);
  });

  it("also considers name and description when present", () => {
    const skill = {
      taskCategory: "unrelated topic",
      skillMarkdown: "Totally unrelated content here.",
      name: "database-migration-helper",
      description: "database migration guidance",
    };
    const score = scoreSkillRelevance(skill, "database migration");
    expect(score).toBeGreaterThan(0);
  });

  it("ignores name/description when absent (no crash on undefined)", () => {
    const skill = { taskCategory: "x", skillMarkdown: "y" };
    expect(() => scoreSkillRelevance(skill, "query")).not.toThrow();
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "any query")).toBe(0);
  });

  it("returns the highest relevance score across all existing skills", () => {
    const skills = [
      { taskCategory: "totally unrelated", skillMarkdown: "nothing in common" },
      { taskCategory: "database migration", skillMarkdown: "database migration guide" },
    ];
    const score = maxNoveltyOverlap(skills, "database migration");
    expect(score).toBe(1);
  });
});
