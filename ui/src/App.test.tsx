import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import App from "./App.tsx";

vi.mock("@/api/client.ts", () => ({
  api: {
    getRuns: vi.fn().mockResolvedValue({ runs: [] }),
    getRun: vi.fn().mockResolvedValue({
      run: {
        id: "run-1",
        linearIssueId: "issue-1",
        linearIssueIdentifier: "ENG-1",
        linearIssueDescription: null,
        linearIssueTitle: "Fix the bug",
        linearIssueUrl: null,
        repo: "acme/widgets",
        branchName: null,
        prNumber: null,
        state: "Planning",
        planVersion: 1,
        approvedPlanVersion: null,
        plannerRuntime: null,
        executorRuntime: null,
        reviewerRuntime: null,
        remediationRuntime: null,
        workingDirectory: "/tmp/wd",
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

vi.mock("@/hooks/useSSE.ts", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useSSE.ts")>("@/hooks/useSSE.ts");
  return { ...actual, useSSE: () => {} };
});

describe("App", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/");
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
