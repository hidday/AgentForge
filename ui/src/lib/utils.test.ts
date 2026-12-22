import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("merges class names and dedupes conflicting Tailwind utilities", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("drops falsy values", () => {
    expect(cn("a", false, undefined, null, "b")).toBe("a b");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for a timestamp under a minute old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("just now");
  });

  it("returns minutes-ago for a timestamp under an hour old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:05:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("5m ago");
  });

  it("returns hours-ago for a timestamp under a day old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T03:00:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("3h ago");
  });

  it("returns days-ago for a timestamp a day or more old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-04T00:00:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("3d ago");
  });

  it("accepts a Date instance as well as a string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("just now");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a short localized date+time", () => {
    const formatted = formatTimestamp("2026-03-15T14:30:45.000Z");
    expect(typeof formatted).toBe("string");
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatted).toMatch(/\d/);
  });

  it("produces the same output for an equivalent Date instance", () => {
    const iso = "2026-03-15T14:30:45.000Z";
    expect(formatTimestamp(new Date(iso))).toBe(formatTimestamp(iso));
  });
});
