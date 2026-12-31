import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("merges class names and dedupes conflicting tailwind classes", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
  });

  it("drops falsy values", () => {
    expect(cn("foo", false, null, undefined, "bar")).toBe("foo bar");
  });

  it("returns an empty string when given nothing truthy", () => {
    expect(cn(false, undefined, null)).toBe("");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for under a minute", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("just now");
  });

  it("returns minutes ago for under an hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:10:00Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("10m ago");
  });

  it("returns hours ago for under a day", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T05:00:00Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("5h ago");
  });

  it("returns days ago for a day or more", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-04T00:00:00Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("3d ago");
  });

  it("accepts a string date", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("just now");
  });

  it("treats a boundary exactly at 60 seconds as 1m ago, not 0m", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("1m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date into a short month/day/time string", () => {
    const result = formatTimestamp(new Date("2026-03-15T14:30:45Z"));
    expect(result).toMatch(/Mar/);
    expect(result).toMatch(/15/);
  });

  it("accepts a string date", () => {
    const result = formatTimestamp("2026-03-15T14:30:45Z");
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });
});
