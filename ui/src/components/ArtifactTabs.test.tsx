import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

vi.mock("@/components/PlanView.tsx", () => ({
  PlanView: ({ plan }: { plan: Record<string, unknown> }) => (
    <div data-testid="plan-view">{JSON.stringify(plan)}</div>
  ),
}));

vi.mock("@/components/ReviewView.tsx", () => ({
  ReviewView: ({ review }: { review: Record<string, unknown> }) => (
    <div data-testid="review-view">{JSON.stringify(review)}</div>
  ),
}));

vi.mock("@/components/ExecutionReportView.tsx", () => ({
  ExecutionReportView: ({ report }: { report: Record<string, unknown> }) => (
    <div data-testid="execution-view">{JSON.stringify(report)}</div>
  ),
}));

function makeArtifact(overrides: Partial<Artifact>): Artifact {
  return {
    id: "a1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText(/No artifacts yet — the run hasn't produced any output\./),
    ).toBeDefined();
  });

  it("only renders tabs for artifact types that are present", () => {
    render(<ArtifactTabs artifacts={[makeArtifact({ type: "Plan" })]} />);
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
  });

  it("defaults to the first available tab and renders its artifact via PlanView", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "s" } })]}
      />,
    );
    expect(screen.getByTestId("plan-view").textContent).toContain("summary");
  });

  it("switches tabs and renders the ReviewView for both PlanReview and Review types", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "a1", type: "Plan" }),
          makeArtifact({ id: "a2", type: "PlanReview", payloadJson: { overallVerdict: "approved" } }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Plan Review" }));
    expect(screen.getByTestId("review-view").textContent).toContain("approved");
  });

  it("renders the ExecutionReportView for the Execution tab", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "a1", type: "Plan" }),
          makeArtifact({ id: "a2", type: "ExecutionReport", payloadJson: { summary: "done" } }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Execution" }));
    expect(screen.getByTestId("execution-view").textContent).toContain("done");
  });

  it("shows 'No data available' when the active tab's artifact type has no matching artifact", async () => {
    // Plan + Review both present, but when switching the active tab def
    // can momentarily have no matching artifact only if artifacts for that
    // type are later removed; simulate via rerender.
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "a1", type: "Plan" }),
          makeArtifact({ id: "a2", type: "Review" }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByTestId("review-view")).toBeDefined();

    rerender(<ArtifactTabs artifacts={[makeArtifact({ id: "a1", type: "Plan" })]} />);
    // The "review" tab's artifact type no longer exists, but activeTab state
    // persists across the prop change, so the content area falls back to the
    // "No data available" message instead of crashing.
    expect(screen.getByText("No data available")).toBeDefined();
  });

  describe("rejection feedback tab", () => {
    it("renders rejection feedback entries sorted by version descending, with source badge", async () => {
      render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({ id: "a1", type: "Plan" }),
            makeArtifact({
              id: "r1",
              type: "RejectionContext",
              version: 1,
              payloadJson: { planVersion: 1, feedback: "First rejection", source: "api" },
            }),
            makeArtifact({
              id: "r2",
              type: "RejectionContext",
              version: 2,
              payloadJson: { planVersion: 2, feedback: "Second rejection", source: "linear" },
            }),
          ]}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));

      const headers = screen.getAllByText(/Plan V\d Rejection/);
      expect(headers[0].textContent).toBe("Plan V2 Rejection");
      expect(headers[1].textContent).toBe("Plan V1 Rejection");
      expect(screen.getByText("First rejection")).toBeDefined();
      expect(screen.getByText("Second rejection")).toBeDefined();
      expect(screen.getByText("linear")).toBeDefined();
      expect(screen.getByText("api")).toBeDefined();
    });

    it("shows the 'No rejection feedback recorded' message when the type disappears while that tab is active", async () => {
      const { rerender } = render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({ id: "p1", type: "Plan" }),
            makeArtifact({
              id: "r1",
              type: "RejectionContext",
              version: 1,
              payloadJson: { planVersion: 1, feedback: "feedback", source: "api" },
            }),
          ]}
        />,
      );
      await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));
      expect(screen.getByText("Plan V1 Rejection")).toBeDefined();

      // Rerender dropping the RejectionContext artifact entirely. The "Rejection
      // Feedback" tab button disappears from availableTabs, but the activeTab
      // state persists at "rejectionFeedback" (React state is not reset by a
      // prop-only rerender), and the Plan tab keeps availableTabs non-empty —
      // so the content area falls back to the "no recorded" message.
      rerender(<ArtifactTabs artifacts={[makeArtifact({ id: "p1", type: "Plan" })]} />);
      expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
    });
  });

  describe("plan revision tab", () => {
    it("shows 'No dispositions recorded' when dispositions array is empty", async () => {
      render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({ id: "a1", type: "PlanRevision", payloadJson: { dispositions: [] } }),
          ]}
        />,
      );
      expect(screen.getByText("No dispositions recorded")).toBeDefined();
    });

    it("renders dispositions with accepted/dismissed/partially_incorporated/default styles", () => {
      render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({
              id: "a1",
              type: "PlanRevision",
              payloadJson: {
                dispositions: [
                  { findingId: "f1", status: "accepted", rationale: "r1" },
                  { findingId: "f2", status: "dismissed", rationale: "r2" },
                  { findingId: "f3", status: "partially_incorporated", rationale: "r3" },
                  { findingId: "f4", status: "other_status", rationale: "r4" },
                ],
              },
            }),
          ]}
        />,
      );
      expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
      expect(screen.getByText("accepted")).toBeDefined();
      expect(screen.getByText("dismissed")).toBeDefined();
      expect(screen.getByText("partially incorporated")).toBeDefined();
      expect(screen.getByText("other status")).toBeDefined();
    });
  });

  describe("remediation tab", () => {
    it("renders resolutions with accepted/rejected/default styles and execution version fallback", () => {
      render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({
              id: "a1",
              type: "Remediation",
              payloadJson: {
                resolution: [
                  { findingId: "f1", status: "accepted", action: "fixed", rationale: "r1" },
                  { findingId: "f2", status: "rejected", action: "wontfix", rationale: "r2" },
                  { findingId: "f3", status: "pending", action: "tbd", rationale: "r3" },
                ],
              },
            }),
          ]}
        />,
      );
      expect(screen.getByText("Resolutions")).toBeDefined();
      expect(screen.getByText("fixed")).toBeDefined();
      expect(screen.getByText("wontfix")).toBeDefined();
      expect(screen.getByText("tbd")).toBeDefined();
      // Falls back to v2 when executionReport.executionVersion is absent
      expect(screen.getByText(/v2 report\./)).toBeDefined();
    });

    it("uses the explicit executionVersion from the remediation payload when present", () => {
      render(
        <ArtifactTabs
          artifacts={[
            makeArtifact({
              id: "a1",
              type: "Remediation",
              payloadJson: {
                resolution: [],
                executionReport: { executionVersion: 5 },
              },
            }),
          ]}
        />,
      );
      expect(screen.getByText(/v5 report\./)).toBeDefined();
    });
  });
});
