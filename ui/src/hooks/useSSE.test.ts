import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useSSE, type DashboardEvent } from "./useSSE.ts";

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  close = vi.fn();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }
}

describe("useSSE", () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    // @ts-expect-error -- installing a minimal EventSource mock for jsdom
    globalThis.EventSource = MockEventSource;
  });

  it("constructs an EventSource pointed at /api/events/stream", () => {
    renderHook(() => useSSE(() => {}));

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0].url).toBe("/api/events/stream");
  });

  it("invokes the callback with the parsed event on a valid JSON message", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));

    const instance = MockEventSource.instances[0];
    const event: DashboardEvent = { type: "run:created", runId: "r1" };
    instance.onmessage!({ data: JSON.stringify(event) });

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it("swallows malformed JSON silently without calling the callback or throwing", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));

    const instance = MockEventSource.instances[0];
    expect(() => instance.onmessage!({ data: "not valid json {{{" })).not.toThrow();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("does not throw when onerror fires", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));

    const instance = MockEventSource.instances[0];
    expect(() => instance.onerror!(new Event("error"))).not.toThrow();
  });

  it("closes the EventSource on unmount", () => {
    const { unmount } = renderHook(() => useSSE(() => {}));
    const instance = MockEventSource.instances[0];

    unmount();

    expect(instance.close).toHaveBeenCalledTimes(1);
  });

  it("does not tear down/recreate the EventSource when onEvent changes between renders, and invokes the latest callback", () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();

    const { rerender } = renderHook(({ cb }) => useSSE(cb), {
      initialProps: { cb: firstCallback },
    });

    expect(MockEventSource.instances).toHaveLength(1);

    rerender({ cb: secondCallback });

    // Still only one EventSource constructed across re-renders.
    expect(MockEventSource.instances).toHaveLength(1);

    const instance = MockEventSource.instances[0];
    const event: DashboardEvent = { type: "run:created", runId: "r2" };
    instance.onmessage!({ data: JSON.stringify(event) });

    expect(firstCallback).not.toHaveBeenCalled();
    expect(secondCallback).toHaveBeenCalledWith(event);
  });
});
