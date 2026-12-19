import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping 3-character sequences, lowercased", () => {
    expect(extractTrigrams("ABCD")).toEqual(new Set(["abc", "bcd"]));
  });

  it("strips punctuation before extracting trigrams", () => {
    expect(extractTrigrams("a-b-c")).toEqual(extractTrigrams("abc"));
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 1 for identical strings", () => {
    expect(trigramSimilarity("auth middleware", "auth middleware")).toBe(1);
  });

  it("returns a value between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("auth middleware setup", "auth middleware teardown");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint strings with no shared trigrams", () => {
    expect(trigramSimilarity("xyz123", "qrs789")).toBe(0);
  });

  it("returns 0 when both inputs are empty strings", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when both inputs are too short to produce any trigram", () => {
    expect(trigramSimilarity("ab", "cd")).toBe(0);
  });

  it("returns 0 when one input is empty and the other is not", () => {
    expect(trigramSimilarity("", "auth middleware")).toBe(0);
  });
});

describe("scoreSkillRelevance", () => {
  it("scores higher for a query matching the task category than an unrelated one", () => {
    const skill = {
      taskCategory: "auth middleware",
      skillMarkdown: "Use JWT tokens for authentication.",
    };
    const relevant = scoreSkillRelevance(skill, "add auth middleware");
    const irrelevant = scoreSkillRelevance(skill, "zzz qqq xxx");
    expect(relevant).toBeGreaterThan(irrelevant);
  });

  it("considers the skill name when present", () => {
    const skill = {
      taskCategory: "database migration",
      skillMarkdown: "Run alembic migrations in order.",
      name: "db-migration-runner",
    };
    const score = scoreSkillRelevance(skill, "db migration runner");
    expect(score).toBeGreaterThan(0);
  });

  it("considers the skill description when present", () => {
    const skill = {
      taskCategory: "rate limiting",
      skillMarkdown: "Use Redis buckets.",
      description: "Use when adding API rate limiting with Redis.",
    };
    const score = scoreSkillRelevance(skill, "API rate limiting with Redis");
    expect(score).toBeGreaterThan(0);
  });

  it("works with only the required fields (no name or description)", () => {
    const skill = { taskCategory: "generic task", skillMarkdown: "Generic advice." };
    const score = scoreSkillRelevance(skill, "generic task");
    expect(score).toBeGreaterThanOrEqual(0);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "any query")).toBe(0);
  });

  it("returns the highest overlap score across all existing skills", () => {
    const skills = [
      { taskCategory: "database migration", skillMarkdown: "Run alembic migrations in order" },
      { taskCategory: "auth middleware", skillMarkdown: "Add auth middleware using JWT tokens" },
    ];
    const overlap = maxNoveltyOverlap(skills, "add auth middleware with JWT");
    const authOnly = scoreSkillRelevance(skills[1], "add auth middleware with JWT");
    expect(overlap).toBe(authOnly);
  });
});
