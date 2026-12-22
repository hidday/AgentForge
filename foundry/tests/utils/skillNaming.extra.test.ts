import { describe, it, expect } from "vitest";
import { slugifySkillName, normalizeSkillName } from "../../src/utils/skillNaming.js";

describe("slugifySkillName - empty-slug fallback", () => {
  it("falls back to 'distilled-skill' when the input has no alphanumeric characters", () => {
    expect(slugifySkillName("!!!???")).toBe("distilled-skill");
    expect(slugifySkillName("")).toBe("distilled-skill");
  });
});

describe("normalizeSkillName - fallback-to-fallback", () => {
  it("slugifies the fallback down to 'distilled-skill' when both name and fallback are unusable", () => {
    expect(normalizeSkillName(undefined, "!!!")).toBe("distilled-skill");
    expect(normalizeSkillName("   ", "###")).toBe("distilled-skill");
  });
});
