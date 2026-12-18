import { describe, expect, it } from "vitest";
import { generateId } from "../../src/utils/ids.js";

describe("generateId", () => {
  it("returns a valid v4 UUID string", () => {
    const id = generateId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  });

  it("returns a different id on each call", () => {
    const a = generateId();
    const b = generateId();
    expect(a).not.toBe(b);
  });
});
