import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn().mockResolvedValue({ runs: [] }),
    fetchPendingIssues: vi.fn().mockResolvedValue({ issues: [] }),
    getRun: vi.fn().mockResolvedValue({
      run: {
        id: "run-1",
        linearIssueId: "LIN-1",
        linearIssueIdentifier: "LIN-1",
        linearIssueDescription: null,
        linearIssueTitle: "Test run",
        linearIssueUrl: null,
        repo: "test-repo",
        branchName: null,
        prNumber: null,
        state: "Todo",
        planVersion: 1,
        approvedPlanVersion: null,
        plannerRuntime: null,
        executorRuntime: null,
        reviewerRuntime: null,
        remediationRuntime: null,
        workingDirectory: "/tmp",
        latestArtifactVersion: 1,
        createdAt: "2024-01-01T00:00:00Z",
        updatedAt: "2024-01-01T00:00:00Z",
      },
      artifacts: [],
      events: [],
    }),
    getRunSkills: vi.fn().mockResolvedValue({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    }),
    getActiveProcesses: vi.fn().mockResolvedValue({ processes: [] }),
  },
}));

class FakeEventSource {
  onmessage: ((ev: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  close() {}
}

import App from "./App.tsx";

describe("App routing", () => {
  beforeEach(() => {
    vi.stubGlobal("EventSource", FakeEventSource as unknown as typeof EventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
  });

  it("renders DashboardPage at the root path", async () => {
    window.history.pushState({}, "", "/");
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Agent Runs")).toBeDefined();
    });
  });

  it("renders RunDetailPage at /runs/:id", async () => {
    window.history.pushState({}, "", "/runs/run-1");
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText("Run Detail")).toBeDefined();
    });
  });
});
