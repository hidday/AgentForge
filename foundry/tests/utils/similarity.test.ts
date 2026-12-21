import { describe, it, expect } from "vitest";
import { extractTrigrams, trigramSimilarity, maxNoveltyOverlap } from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("lowercases and strips punctuation before extracting trigrams", () => {
    expect(extractTrigrams("Hi, World!")).toEqual(extractTrigrams("hi world"));
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
  });

  it("extracts overlapping trigrams from a longer string", () => {
    expect(extractTrigrams("abcd")).toEqual(new Set(["abc", "bcd"]));
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both strings are empty", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when both strings are too short to form trigrams", () => {
    expect(trigramSimilarity("a", "bb")).toBe(0);
  });

  it("returns 1 for identical strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns a partial score for partially overlapping strings", () => {
    const score = trigramSimilarity("hello world", "hello there");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint strings", () => {
    expect(trigramSimilarity("abc", "xyz")).toBe(0);
  });
});

describe("scoreSkillRelevance / maxNoveltyOverlap", () => {
  it("maxNoveltyOverlap returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("maxNoveltyOverlap returns the best score among several skills", () => {
    const score = maxNoveltyOverlap(
      [
        { taskCategory: "totally unrelated", skillMarkdown: "nothing in common here" },
        { taskCategory: "database migrations", skillMarkdown: "database migrations guide" },
      ],
      "database migrations",
    );
    expect(score).toBeGreaterThan(0);
  });
});
