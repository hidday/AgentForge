import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("merges plain class name strings", () => {
    expect(cn("a", "b")).toBe("a b");
  });

  it("drops falsy values", () => {
    expect(cn("a", false, undefined, null, "b")).toBe("a b");
  });

  it("merges conflicting tailwind classes, keeping the last one", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("supports conditional object syntax", () => {
    expect(cn("base", { active: true, hidden: false })).toBe("base active");
  });
});

describe("relativeTime", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T12:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for timestamps under a minute old", () => {
    expect(relativeTime(new Date("2024-01-01T11:59:30Z"))).toBe("just now");
  });

  it("returns minutes ago for timestamps under an hour old", () => {
    expect(relativeTime(new Date("2024-01-01T11:55:00Z"))).toBe("5m ago");
  });

  it("returns hours ago for timestamps under a day old", () => {
    expect(relativeTime(new Date("2024-01-01T09:00:00Z"))).toBe("3h ago");
  });

  it("returns days ago for timestamps a day or more old", () => {
    expect(relativeTime(new Date("2023-12-30T12:00:00Z"))).toBe("2d ago");
  });

  it("accepts a string date as well as a Date object", () => {
    expect(relativeTime("2024-01-01T11:59:50Z")).toBe("just now");
  });

  it("handles boundary at exactly 60 seconds as minutes", () => {
    expect(relativeTime(new Date("2024-01-01T11:59:00Z"))).toBe("1m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a short localized timestamp", () => {
    const result = formatTimestamp("2024-03-15T14:30:45Z");
    // Avoid asserting exact locale-rendered text (TZ dependent); check shape instead.
    expect(result).toMatch(/\d{1,2}:\d{2}:\d{2}/);
    expect(result).toMatch(/Mar/);
  });

  it("accepts a Date object", () => {
    const result = formatTimestamp(new Date("2024-03-15T14:30:45Z"));
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });
});
