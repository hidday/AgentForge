import { describe, it, expect } from "vitest";
import { parseLinearCommand } from "../../src/linear/linearCommandParser.js";

describe("parseLinearCommand - empty/whitespace-only input", () => {
  it("returns null for an empty string", () => {
    expect(parseLinearCommand("")).toBeNull();
  });

  it("returns null for a whitespace-only string", () => {
    expect(parseLinearCommand("   \n   ")).toBeNull();
  });
});
