import { describe, it, expect } from "vitest";
import { slugifySkillName } from "../../src/utils/skillNaming.js";

describe("slugifySkillName empty-slug fallback", () => {
  it("falls back to 'distilled-skill' when the input has no alphanumeric characters", () => {
    expect(slugifySkillName("!!!")).toBe("distilled-skill");
  });

  it("falls back to 'distilled-skill' for a whitespace-only input", () => {
    expect(slugifySkillName("   ")).toBe("distilled-skill");
  });

  it("falls back to 'distilled-skill' for an empty string", () => {
    expect(slugifySkillName("")).toBe("distilled-skill");
  });
});
