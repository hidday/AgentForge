import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils";

describe("cn", () => {
  it("merges plain class name strings", () => {
    expect(cn("a", "b")).toBe("a b");
  });

  it("drops falsy values", () => {
    const isActive = false;
    expect(cn("a", isActive && "b", undefined, null, "c")).toBe("a c");
  });

  it("resolves conflicting tailwind classes, keeping the last one", () => {
    // tailwind-merge should collapse conflicting padding utilities
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("supports conditional object syntax from clsx", () => {
    expect(cn({ a: true, b: false }, "c")).toBe("a c");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for timestamps less than 60 seconds old", () => {
    const now = new Date("2026-01-01T00:00:30.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("just now");
  });

  it("returns 'just now' at the 0-second boundary", () => {
    const now = new Date("2026-01-01T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(now)).toBe("just now");
  });

  it("returns minutes-ago just past the 60 second boundary", () => {
    const now = new Date("2026-01-01T00:01:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("1m ago");
  });

  it("returns minutes-ago for timestamps less than an hour old", () => {
    const now = new Date("2026-01-01T00:45:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("45m ago");
  });

  it("returns hours-ago just past the 60 minute boundary", () => {
    const now = new Date("2026-01-01T01:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("1h ago");
  });

  it("returns hours-ago for timestamps less than a day old", () => {
    const now = new Date("2026-01-01T12:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("12h ago");
  });

  it("returns days-ago just past the 24 hour boundary", () => {
    const now = new Date("2026-01-02T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("1d ago");
  });

  it("returns days-ago for timestamps several days old", () => {
    const now = new Date("2026-01-10T00:00:00.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("9d ago");
  });

  it("accepts a string date, not just a Date instance", () => {
    const now = new Date("2026-01-01T00:00:30.000Z");
    vi.useFakeTimers();
    vi.setSystemTime(now);
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("just now");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a short, human-readable timestamp", () => {
    const result = formatTimestamp("2026-03-15T14:30:45.000Z");
    // Exact rendering depends on the host's ICU/locale data, so assert on
    // the pieces that formatTimestamp's own options guarantee rather than a
    // single literal string.
    expect(result).toContain("15");
    expect(result).toMatch(/\d{1,2}:\d{2}:\d{2}/);
  });

  it("accepts a Date instance directly", () => {
    const date = new Date("2026-06-01T00:00:00.000Z");
    const result = formatTimestamp(date);
    expect(typeof result).toBe("string");
    expect(result.length).toBeGreaterThan(0);
  });
});
