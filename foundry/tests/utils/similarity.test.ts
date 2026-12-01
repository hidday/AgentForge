import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("extracts overlapping trigrams, lowercased and with punctuation stripped", () => {
    const trigrams = extractTrigrams("Go!");
    // "Go!" -> "go" after stripping punctuation, length 2 -> no 3-char trigrams possible
    expect(trigrams.size).toBe(0);
  });

  it("extracts trigrams from a longer normalized string", () => {
    const trigrams = extractTrigrams("cat");
    expect(trigrams.has("cat")).toBe(true);
    expect(trigrams.size).toBe(1);
  });

  it("returns an empty set for an empty string", () => {
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both strings are empty (both trigram sets empty)", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when one string is empty (too short for trigrams) and the other is not", () => {
    expect(trigramSimilarity("", "cat")).toBe(0);
    expect(trigramSimilarity("cat", "")).toBe(0);
  });

  it("returns 1 for identical non-empty strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns a value strictly between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("hello world", "hello there");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint non-empty strings", () => {
    expect(trigramSimilarity("abc", "xyz")).toBe(0);
  });
});

describe("scoreSkillRelevance", () => {
  it("scores against taskCategory and skillMarkdown when name/description are absent", () => {
    const score = scoreSkillRelevance(
      { taskCategory: "authentication setup", skillMarkdown: "How to set up auth" },
      "authentication setup",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("includes the name (with dashes replaced by spaces) when provided", () => {
    const score = scoreSkillRelevance(
      {
        taskCategory: "unrelated",
        skillMarkdown: "unrelated content",
        name: "oauth-setup-flow",
      },
      "oauth setup flow",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("includes the description when provided", () => {
    const score = scoreSkillRelevance(
      {
        taskCategory: "unrelated",
        skillMarkdown: "unrelated content",
        description: "Configuring OAuth2 login flows",
      },
      "configuring oauth2 login flows",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("returns 0 when nothing overlaps the query at all", () => {
    const score = scoreSkillRelevance(
      { taskCategory: "xyz", skillMarkdown: "xyz" },
      "qqq",
    );
    expect(score).toBe(0);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "any query")).toBe(0);
  });

  it("returns the maximum relevance score across all skills", () => {
    const skills = [
      { taskCategory: "totally unrelated", skillMarkdown: "nothing in common" },
      { taskCategory: "database migration", skillMarkdown: "database migration steps" },
    ];
    const score = maxNoveltyOverlap(skills, "database migration");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThanOrEqual(1);
  });
});
