import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("merges class names and resolves tailwind conflicts (later wins)", () => {
    expect(cn("p-2", "p-4")).toBe("p-4");
  });

  it("drops falsy values", () => {
    expect(cn("foo", false, null, undefined, "bar")).toBe("foo bar");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for a time less than 60 seconds ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("just now");
  });

  it("returns minutes ago for a time between 1 and 59 minutes ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:05:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("5m ago");
  });

  it("returns hours ago for a time between 1 and 23 hours ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T03:00:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("3h ago");
  });

  it("returns days ago for a time 24+ hours ago", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-03T00:00:00.000Z"));
    expect(relativeTime("2026-01-01T00:00:00.000Z")).toBe("2d ago");
  });

  it("accepts a Date instance as well as a string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30.000Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00.000Z"))).toBe("just now");
  });
});

describe("formatTimestamp", () => {
  it("formats a date string into a localized month/day/time string", () => {
    const result = formatTimestamp("2026-03-15T14:30:45.000Z");
    expect(result).toMatch(/Mar/);
    expect(result).toMatch(/15/);
  });

  it("accepts a Date instance", () => {
    const result = formatTimestamp(new Date("2026-03-15T14:30:45.000Z"));
    expect(result).toMatch(/Mar/);
  });
});
