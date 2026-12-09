import { describe, it, expect, vi, afterEach } from "vitest";
import { cn, relativeTime, formatTimestamp } from "./utils.ts";

describe("cn", () => {
  it("merges class names and resolves conflicting tailwind utilities", () => {
    expect(cn("px-2", "px-4")).toBe("px-4");
  });

  it("drops falsy values", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });
});

describe("relativeTime", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns 'just now' for timestamps under a minute old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("just now");
  });

  it("returns minutes for timestamps under an hour old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:10:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("10m ago");
  });

  it("returns hours for timestamps under a day old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T05:00:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("5h ago");
  });

  it("returns days for timestamps a day or more old", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-03T00:00:00Z"));
    expect(relativeTime("2026-01-01T00:00:00Z")).toBe("2d ago");
  });

  it("accepts a Date instance as well as an ISO string", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:30Z"));
    expect(relativeTime(new Date("2026-01-01T00:00:00Z"))).toBe("just now");
  });
});

describe("formatTimestamp", () => {
  it("formats a date into a locale string containing the month and day", () => {
    const formatted = formatTimestamp("2026-03-15T10:30:45Z");
    expect(formatted).toMatch(/Mar/);
    expect(formatted).toMatch(/15/);
  });

  it("accepts a Date instance as well as an ISO string", () => {
    const formatted = formatTimestamp(new Date("2026-03-15T10:30:45Z"));
    expect(formatted).toMatch(/Mar/);
  });
});
