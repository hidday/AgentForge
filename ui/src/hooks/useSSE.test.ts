import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useSSE, type DashboardEvent } from "./useSSE.ts";

class MockEventSource {
  static instances: MockEventSource[] = [];
  url: string;
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onerror: ((this: EventSource, ev: Event) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  close() {
    this.closed = true;
  }
}

describe("useSSE", () => {
  beforeEach(() => {
    MockEventSource.instances = [];
    vi.stubGlobal("EventSource", MockEventSource);
  });

  it("opens an EventSource against the events stream endpoint", () => {
    renderHook(() => useSSE(vi.fn()));

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]!.url).toBe("/api/events/stream");
  });

  it("invokes the callback with the parsed event on message", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));

    const event: DashboardEvent = { type: "run:created", runId: "r1" };
    MockEventSource.instances[0]!.onmessage!({
      data: JSON.stringify(event),
    } as MessageEvent);

    expect(onEvent).toHaveBeenCalledWith(event);
  });

  it("silently ignores malformed JSON payloads", () => {
    const onEvent = vi.fn();
    renderHook(() => useSSE(onEvent));

    expect(() =>
      MockEventSource.instances[0]!.onmessage!({ data: "not json" } as MessageEvent),
    ).not.toThrow();
    expect(onEvent).not.toHaveBeenCalled();
  });

  it("does not throw when onerror fires", () => {
    renderHook(() => useSSE(vi.fn()));

    expect(() =>
      MockEventSource.instances[0]!.onerror!.call(
        MockEventSource.instances[0] as unknown as EventSource,
        new Event("error"),
      ),
    ).not.toThrow();
  });

  it("closes the EventSource on unmount", () => {
    const { unmount } = renderHook(() => useSSE(vi.fn()));

    unmount();

    expect(MockEventSource.instances[0]!.closed).toBe(true);
  });

  it("always calls the latest callback without reopening the connection", () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ cb }) => useSSE(cb), {
      initialProps: { cb: first },
    });

    rerender({ cb: second });
    expect(MockEventSource.instances).toHaveLength(1);

    const event: DashboardEvent = { type: "run:created", runId: "r1" };
    MockEventSource.instances[0]!.onmessage!({
      data: JSON.stringify(event),
    } as MessageEvent);

    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith(event);
  });
});
