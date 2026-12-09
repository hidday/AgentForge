import { describe, it, expect } from "vitest";
import {
  extractTrigrams,
  trigramSimilarity,
  scoreSkillRelevance,
  maxNoveltyOverlap,
} from "../../src/utils/similarity.js";

describe("extractTrigrams", () => {
  it("lowercases and strips punctuation before extracting trigrams", () => {
    const trigrams = extractTrigrams("Hi, World!");
    expect(trigrams.has("hiw")).toBe(false);
    expect(trigrams.has("wor")).toBe(true);
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both inputs are too short to produce trigrams", () => {
    expect(trigramSimilarity("ab", "")).toBe(0);
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 1 for identical strings with trigrams", () => {
    expect(trigramSimilarity("deploy service", "deploy service")).toBe(1);
  });

  it("returns a value between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("deploy the service", "deploy the application");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });
});

describe("scoreSkillRelevance", () => {
  it("scores against taskCategory and skillMarkdown and picks the max", () => {
    const score = scoreSkillRelevance(
      { taskCategory: "deployment pipeline", skillMarkdown: "How to deploy the pipeline safely" },
      "deployment pipeline",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("also considers name and description when present", () => {
    const score = scoreSkillRelevance(
      {
        taskCategory: "unrelated",
        skillMarkdown: "unrelated content",
        name: "deployment-pipeline",
        description: "deployment pipeline guidance",
      },
      "deployment pipeline",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("ignores name/description when absent", () => {
    const score = scoreSkillRelevance(
      { taskCategory: "deployment pipeline", skillMarkdown: "deploy", name: null, description: null },
      "deployment pipeline",
    );
    expect(score).toBeGreaterThan(0);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 for an empty skills array", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the max relevance score across all skills", () => {
    const score = maxNoveltyOverlap(
      [
        { taskCategory: "unrelated topic", skillMarkdown: "nothing in common" },
        { taskCategory: "deployment pipeline", skillMarkdown: "deploy the pipeline" },
      ],
      "deployment pipeline",
    );
    expect(score).toBeGreaterThan(0);
  });
});
