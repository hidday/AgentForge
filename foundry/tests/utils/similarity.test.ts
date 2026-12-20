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
    expect(trigrams.has("wor")).toBe(true);
    expect(trigrams.has("rld")).toBe(true);
    // the comma is stripped but the space between words is preserved
    expect([...trigrams].some((t) => t.includes(","))).toBe(false);
  });

  it("returns an empty set for strings shorter than 3 characters", () => {
    expect(extractTrigrams("ab").size).toBe(0);
    expect(extractTrigrams("").size).toBe(0);
  });
});

describe("trigramSimilarity", () => {
  it("returns 0 when both strings are empty", () => {
    expect(trigramSimilarity("", "")).toBe(0);
  });

  it("returns 0 when one side is empty but the other is not (no shared trigrams)", () => {
    expect(trigramSimilarity("", "hello world")).toBe(0);
    expect(trigramSimilarity("hello world", "")).toBe(0);
  });

  it("returns 1 for identical strings", () => {
    expect(trigramSimilarity("deploy the service", "deploy the service")).toBe(1);
  });

  it("returns a value strictly between 0 and 1 for partially overlapping strings", () => {
    const score = trigramSimilarity("deploy the backend service", "deploy the frontend app");
    expect(score).toBeGreaterThan(0);
    expect(score).toBeLessThan(1);
  });

  it("returns 0 for completely disjoint strings with no shared trigrams", () => {
    expect(trigramSimilarity("xyz", "qrs")).toBe(0);
  });
});

describe("scoreSkillRelevance", () => {
  it("scores against taskCategory and skillMarkdown when name/description are absent", () => {
    const score = scoreSkillRelevance(
      { taskCategory: "database migration", skillMarkdown: "Run database migrations safely." },
      "database migration",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("considers the name (with hyphens replaced by spaces) when present", () => {
    const skill = {
      taskCategory: "unrelated",
      skillMarkdown: "nothing relevant here at all",
      name: "deploy-service",
    };
    const score = scoreSkillRelevance(skill, "deploy service");
    const withoutName = scoreSkillRelevance(
      { taskCategory: skill.taskCategory, skillMarkdown: skill.skillMarkdown },
      "deploy service",
    );
    expect(score).toBeGreaterThan(withoutName);
  });

  it("considers the description when present", () => {
    const skill = {
      taskCategory: "unrelated",
      skillMarkdown: "nothing relevant here at all",
      description: "deploy the service to production",
    };
    const score = scoreSkillRelevance(skill, "deploy the service to production");
    expect(score).toBe(1);
  });

  it("ignores a null name or description rather than scoring against it", () => {
    const score = scoreSkillRelevance(
      {
        taskCategory: "deploy service",
        skillMarkdown: "deploy service markdown",
        name: null,
        description: null,
      },
      "deploy service",
    );
    expect(score).toBeGreaterThan(0);
  });

  it("only considers the first 200 characters of skillMarkdown", () => {
    const longMarkdown = "x".repeat(200) + "unique-tail-content-for-matching";
    const score = scoreSkillRelevance(
      { taskCategory: "irrelevant", skillMarkdown: longMarkdown },
      "unique-tail-content-for-matching",
    );
    expect(score).toBe(0);
  });
});

describe("maxNoveltyOverlap", () => {
  it("returns 0 when there are no existing skills", () => {
    expect(maxNoveltyOverlap([], "anything")).toBe(0);
  });

  it("returns the highest overlap score among existing skills", () => {
    const skills = [
      { taskCategory: "unrelated topic", skillMarkdown: "nothing in common" },
      { taskCategory: "database migration", skillMarkdown: "run database migration scripts" },
    ];
    const score = maxNoveltyOverlap(skills, "database migration");
    expect(score).toBeGreaterThan(0);
    const soloScore = scoreSkillRelevance(skills[1], "database migration");
    expect(score).toBe(soloScore);
  });
});
