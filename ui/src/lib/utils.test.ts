import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("joins simple class name strings", () => {
    expect(cn("a", "b")).toBe("a b");
  });

  it("drops falsy values (undefined, null, false)", () => {
    expect(cn("a", undefined, null, false, "b")).toBe("a b");
  });

  it("merges conflicting tailwind classes, keeping the last one", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("supports conditional object syntax from clsx", () => {
    expect(cn({ a: true, b: false }, "c")).toBe("a c");
  });

  it("returns an empty string when given no meaningful input", () => {
    expect(cn()).toBe("");
    expect(cn(undefined, null, false)).toBe("");
  });
});

describe("relativeTime", () => {
  const NOW = new Date("2024-06-15T12:00:00Z");

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for a timestamp less than 60 seconds ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 30 * 1000).toISOString();
    expect(relativeTime(date)).toBe("just now");
  });

  it("returns 'just now' for a timestamp exactly 0 seconds ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    expect(relativeTime(NOW.toISOString())).toBe("just now");
  });

  it("returns minutes-ago format between 1 minute and 1 hour", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 5 * 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("5m ago");
  });

  it("returns 'just now' right at the 60 second boundary (60s => minutes branch, 1m ago)", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("1m ago");
  });

  it("returns hours-ago format between 1 hour and 24 hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 3 * 60 * 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("3h ago");
  });

  it("returns 'Xh ago' right at the 60 minute boundary", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 60 * 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("1h ago");
  });

  it("returns days-ago format for more than 24 hours", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("2d ago");
  });

  it("returns 'Xd ago' right at the 24 hour boundary", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 24 * 60 * 60 * 1000).toISOString();
    expect(relativeTime(date)).toBe("1d ago");
  });

  it("accepts a Date object as well as a string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const date = new Date(NOW.getTime() - 10 * 60 * 1000);
    expect(relativeTime(date)).toBe("10m ago");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into the expected short format", () => {
    const result = formatTimestamp("2024-06-15T12:34:56Z");
    // en-US short format: "Jun 15, HH:MM:SS" (hour depends on local TZ, so
    // just assert the stable parts: month/day and comma-separated structure).
    expect(result).toMatch(/^Jun 15, \d{2}:\d{2}:\d{2}\s?(AM|PM)?$/i);
  });

  it("accepts a Date object as well as a string", () => {
    const result = formatTimestamp(new Date("2024-01-01T00:00:00Z"));
    expect(result).toMatch(/^Jan 1, \d{2}:\d{2}:\d{2}\s?(AM|PM)?$/i);
  });
});
