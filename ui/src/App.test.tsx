import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App.tsx";

vi.mock("@/hooks/useRuns.ts", () => ({
  useRuns: () => ({ runs: [], loading: false, error: null, refetch: vi.fn() }),
}));

vi.mock("@/api/client.ts", () => ({
  api: { fetchPendingIssues: vi.fn().mockResolvedValue({ issues: [] }) },
}));

class FakeEventSource {
  onmessage: ((msg: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

describe("App", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the dashboard route at the root path", () => {
    vi.stubGlobal("EventSource", FakeEventSource);
    render(<App />);
    expect(screen.getByText("Agent Runs")).toBeDefined();
  });
});
