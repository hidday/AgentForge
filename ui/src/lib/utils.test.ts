import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("joins plain class name strings", () => {
    expect(cn("foo", "bar")).toBe("foo bar");
  });

  it("drops falsy values", () => {
    expect(cn("foo", false, null, undefined, "bar")).toBe("foo bar");
  });

  it("merges conflicting Tailwind utility classes, keeping the last one", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
  });

  it("applies conditional object entries from clsx", () => {
    expect(cn("base", { active: true, hidden: false })).toBe("base active");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for timestamps under a minute old", () => {
    const now = new Date("2026-01-01T00:01:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(relativeTime(new Date("2026-01-01T00:00:30Z"))).toBe("just now");
  });

  it("returns minutes ago for timestamps under an hour old", () => {
    const now = new Date("2026-01-01T01:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(relativeTime(new Date("2026-01-01T00:55:00Z"))).toBe("5m ago");
  });

  it("returns hours ago for timestamps under a day old", () => {
    const now = new Date("2026-01-02T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(relativeTime(new Date("2026-01-01T21:00:00Z"))).toBe("3h ago");
  });

  it("returns days ago for timestamps a day or more old", () => {
    const now = new Date("2026-01-10T00:00:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(relativeTime(new Date("2026-01-07T00:00:00Z"))).toBe("3d ago");
  });

  it("accepts an ISO date string as well as a Date object", () => {
    const now = new Date("2026-01-01T00:10:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);

    expect(relativeTime("2026-01-01T00:05:00Z")).toBe("5m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a localized month/day/time string", () => {
    const formatted = formatTimestamp("2026-06-15T14:30:45Z");
    // Exact rendering depends on the runner's timezone; assert structure
    // rather than a hardcoded clock value.
    expect(formatted).toMatch(/[A-Za-z]{3} \d{1,2},? \d{2}:\d{2}:\d{2}/);
  });

  it("accepts a Date object directly", () => {
    const formatted = formatTimestamp(new Date("2026-06-15T14:30:45Z"));
    expect(typeof formatted).toBe("string");
    expect(formatted.length).toBeGreaterThan(0);
  });
});
