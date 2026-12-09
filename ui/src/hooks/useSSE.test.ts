import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useSSE, type DashboardEvent } from "./useSSE.ts";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  closed = false;
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }
  close() {
    this.closed = true;
  }
}

type GlobalWithEventSource = typeof globalThis & { EventSource: typeof FakeEventSource };

describe("useSSE", () => {
  let original: typeof FakeEventSource | undefined;

  beforeEach(() => {
    FakeEventSource.instances = [];
    original = (globalThis as GlobalWithEventSource).EventSource;
    (globalThis as GlobalWithEventSource).EventSource = FakeEventSource;
  });

  afterEach(() => {
    (globalThis as GlobalWithEventSource).EventSource = original as typeof FakeEventSource;
  });

  it("opens exactly one EventSource to the events stream endpoint", () => {
    renderHook(() => useSSE(vi.fn()));
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0]!.url).toBe("/api/events/stream");
  });

  it("parses incoming messages and forwards them to the callback", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));
    const source = FakeEventSource.instances[0]!;
    const event: DashboardEvent = { type: "run:created", runId: "run-1" };
    source.onmessage!({ data: JSON.stringify(event) } as MessageEvent);
    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it("ignores malformed message payloads instead of throwing", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));
    const source = FakeEventSource.instances[0]!;
    expect(() => source.onmessage!({ data: "not json" } as MessageEvent)).not.toThrow();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("always forwards to the latest callback without re-subscribing on callback change", () => {
    const onEventA = vi.fn();
    const { rerender } = renderHook(({ cb }) => useSSE(cb), {
      initialProps: { cb: onEventA as (event: DashboardEvent) => void },
    });
    expect(FakeEventSource.instances).toHaveLength(1);

    const onEventB = vi.fn();
    rerender({ cb: onEventB });
    expect(FakeEventSource.instances).toHaveLength(1);

    const source = FakeEventSource.instances[0]!;
    const event: DashboardEvent = { type: "run:created", runId: "run-2" };
    source.onmessage!({ data: JSON.stringify(event) } as MessageEvent);

    expect(onEventA).not.toHaveBeenCalled();
    expect(onEventB).toHaveBeenCalledWith(event);
  });

  it("closes the EventSource on unmount", () => {
    const { unmount } = renderHook(() => useSSE(vi.fn()));
    const source = FakeEventSource.instances[0]!;
    expect(source.closed).toBe(false);
    unmount();
    expect(source.closed).toBe(true);
  });

  it("the onerror handler can be invoked without throwing (EventSource auto-reconnects)", () => {
    renderHook(() => useSSE(vi.fn()));
    const source = FakeEventSource.instances[0]!;
    expect(() => source.onerror!()).not.toThrow();
  });
});
