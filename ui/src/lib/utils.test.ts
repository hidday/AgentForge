import { describe, it, expect } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("joins plain class strings", () => {
    expect(cn("a", "b")).toBe("a b");
  });

  it("drops falsy values from conditional classes", () => {
    const showB = false;
    expect(cn("a", showB && "b", undefined, null, "c")).toBe("a c");
  });

  it("merges conflicting tailwind utilities, keeping the last one", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("returns an empty string when given no usable input", () => {
    expect(cn()).toBe("");
  });
});

describe("relativeTime", () => {
  it("reports 'just now' for a timestamp under 60 seconds old", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 30 * 1000))).toBe("just now");
  });

  it("reports whole minutes for a timestamp under an hour old", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 5 * 60 * 1000))).toBe("5m ago");
  });

  it("reports whole hours for a timestamp under a day old", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 3 * 60 * 60 * 1000))).toBe("3h ago");
  });

  it("reports whole days for a timestamp a day or more old", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 2 * 24 * 60 * 60 * 1000))).toBe("2d ago");
  });

  it("accepts an ISO date string as well as a Date", () => {
    const now = Date.now();
    const iso = new Date(now - 10 * 1000).toISOString();
    expect(relativeTime(iso)).toBe("just now");
  });

  it("is on the minute boundary: 59s stays 'just now', 60s becomes '1m ago'", () => {
    const now = Date.now();
    expect(relativeTime(new Date(now - 59 * 1000))).toBe("just now");
    expect(relativeTime(new Date(now - 60 * 1000))).toBe("1m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a short month/day/time representation", () => {
    const formatted = formatTimestamp("2024-03-15T14:30:45Z");
    // Locale-rendered output varies by environment timezone, so assert on
    // the stable structural pieces rather than the exact string.
    expect(formatted).toMatch(/Mar/);
    expect(formatted).toMatch(/15/);
    expect(formatted).toMatch(/\d{2}:\d{2}:\d{2}/);
  });

  it("accepts a Date instance as well as a string", () => {
    const formatted = formatTimestamp(new Date("2024-01-01T00:00:00Z"));
    expect(formatted).toMatch(/Jan/);
    expect(typeof formatted).toBe("string");
    expect(formatted.length).toBeGreaterThan(0);
  });
});
