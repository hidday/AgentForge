import { describe, expect, it } from "vitest";
import { extractTrigrams, maxNoveltyOverlap, scoreSkillRelevance, trigramSimilarity } from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("lowercases and strips punctuation before extracting trigrams", () => {
    const trigrams = extractTrigrams("Hi, World!");
    expect(trigrams.has("hi ")).toBe(true);
    expect(trigrams.has("wor")).toBe(true);
    expect([...trigrams].some((t) => /[,!]/.test(t))).toBe(false);
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both strings are empty (both trigram sets empty)", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when one string is empty/too short but the other is not (union > 0, no intersection)", () => {
    expect(trigramSimilarity("", "hello world")).toBe(0);
    expect(trigramSimilarity("ab", "hello world")).toBe(0);
  });

  it("returns 1 for identical non-empty strings", () => {
    expect(trigramSimilarity("hello world", "hello world")).toBe(1);
  });

  it("returns a value strictly between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("hello world", "hello there");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });
});

describe("scoreSkillRelevance", () => {
  const baseSkill = {
    taskCategory: "deploy pipeline",
    skillMarkdown: "This skill deploys the pipeline to production safely.",
  };

  it("scores using taskCategory and skillMarkdown when name/description are absent", () => {
    const score = scoreSkillRelevance(baseSkill, "deploy pipeline");
    expect(score).toBeGreaterThan(0);
  });

  it("factors in name (with hyphens replaced by spaces) when present", () => {
    const withName = { ...baseSkill, name: "deploy-pipeline-skill" };
    const scoreWithout = scoreSkillRelevance(baseSkill, "deploy pipeline skill");
    const scoreWith = scoreSkillRelevance(withName, "deploy pipeline skill");
    expect(scoreWith).toBeGreaterThanOrEqual(scoreWithout);
  });

  it("factors in description when present", () => {
    const withDescription = { ...baseSkill, description: "handles production rollout" };
    const score = scoreSkillRelevance(withDescription, "production rollout");
    expect(score).toBeGreaterThan(0);
  });

  it("ignores null name/description rather than throwing", () => {
    const withNulls = { ...baseSkill, name: null, description: null };
    expect(() => scoreSkillRelevance(withNulls, "deploy pipeline")).not.toThrow();
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the max relevance score across all provided skills", () => {
    const skills = [
      { taskCategory: "unrelated topic", skillMarkdown: "nothing in common here at all" },
      { taskCategory: "deploy pipeline", skillMarkdown: "deploy pipeline to production" },
    ];
    const score = maxNoveltyOverlap(skills, "deploy pipeline");
    const directScore = trigramSimilarity("deploy pipeline", "deploy pipeline");
    expect(score).toBeCloseTo(Math.max(directScore, 0), 5);
    expect(score).toBeGreaterThan(0);
  });
});
