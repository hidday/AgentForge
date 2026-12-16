import { describe, it, expect } from "vitest";
import { generateId } from "../../src/utils/ids.js";

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe("generateId", () => {
  it("returns a non-empty string", () => {
    const id = generateId();

    expect(typeof id).toBe("string");
    expect(id.length).toBeGreaterThan(0);
  });

  it("returns a well-formed UUID v4", () => {
    const id = generateId();

    expect(id).toMatch(UUID_V4_RE);
  });

  it("produces a unique value on every call", () => {
    const ids = Array.from({ length: 50 }, () => generateId());
    const unique = new Set(ids);

    expect(unique.size).toBe(ids.length);
  });
});
