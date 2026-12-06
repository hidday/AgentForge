import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn().mockResolvedValue({ runs: [] }),
    fetchPendingIssues: vi.fn().mockResolvedValue({ issues: [] }),
    getRun: vi.fn().mockResolvedValue({
      run: {
        id: "run-1",
        linearIssueId: "issue-1",
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: null,
        linearIssueTitle: "Fix the bug",
        linearIssueUrl: null,
        repo: "org/repo",
        branchName: null,
        prNumber: null,
        state: "Implementing",
        planVersion: 1,
        approvedPlanVersion: 1,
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

class MockEventSource {
  onmessage: ((msg: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  close() {}
}

import App from "./App.tsx";

describe("App", () => {
  beforeEach(() => {
    vi.stubGlobal("EventSource", MockEventSource as unknown as typeof EventSource);
    window.history.pushState({}, "", "/");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders the dashboard page at the root route", async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText("Agent Runs")).toBeDefined());
  });

  it("renders the run detail page at /runs/:id", async () => {
    window.history.pushState({}, "", "/runs/run-1");
    render(<App />);
    await waitFor(() => expect(screen.getByText("Run Detail")).toBeDefined());
  });
});
