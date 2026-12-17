import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("joins multiple class name strings", () => {
    expect(cn("a", "b", "c")).toBe("a b c");
  });

  it("drops falsy values", () => {
    expect(cn("a", false, undefined, null, "", "b")).toBe("a b");
  });

  it("merges conflicting tailwind utility classes, keeping the last one", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("supports conditional object syntax", () => {
    expect(cn({ a: true, b: false }, "c")).toBe("a c");
  });

  it("returns an empty string when given nothing truthy", () => {
    expect(cn(false, undefined, null)).toBe("");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for a timestamp under a minute old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("just now");
  });

  it("returns minutes-ago for a timestamp under an hour old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:05:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("5m ago");
  });

  it("returns hours-ago for a timestamp under a day old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T03:00:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("3h ago");
  });

  it("returns days-ago for a timestamp a day or more old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-04T00:00:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("3d ago");
  });

  it("accepts a Date instance as well as a string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:10:00Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("10m ago");
  });

  it("is exactly at the 60-second boundary (60s => minutes, not 'just now')", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("1m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a short month/day/time representation", () => {
    const result = formatTimestamp("2026-03-15T14:30:05Z");
    // Avoid asserting on a specific timezone-rendered value; assert structure instead.
    expect(result).toMatch(/[A-Za-z]{3} \d{1,2}, \d{2}:\d{2}:\d{2}/);
  });

  it("accepts a Date instance", () => {
    const result = formatTimestamp(new Date("2026-03-15T14:30:05Z"));
    expect(result).toMatch(/[A-Za-z]{3} \d{1,2}, \d{2}:\d{2}:\d{2}/);
  });
});
