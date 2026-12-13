import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Artifact } from "@/api/client.ts";

// Mock the child view components so we test ArtifactTabs' own tab-selection
// logic, not the children's rendering (same pattern as ChatPanel.test.tsx
// mocking Markdown).
vi.mock("./PlanView.tsx", () => ({
  PlanView: ({ plan }: { plan: unknown }) => (
    <div data-testid="plan-view">{JSON.stringify(plan)}</div>
  ),
}));
vi.mock("./ReviewView.tsx", () => ({
  ReviewView: ({ review }: { review: unknown }) => (
    <div data-testid="review-view">{JSON.stringify(review)}</div>
  ),
}));
vi.mock("./ExecutionReportView.tsx", () => ({
  ExecutionReportView: ({ report }: { report: unknown }) => (
    <div data-testid="execution-view">{JSON.stringify(report)}</div>
  ),
}));

import { ArtifactTabs } from "./ArtifactTabs.tsx";

let idCounter = 0;
function makeArtifact(
  type: string,
  payloadJson: unknown,
  version = 1,
): Artifact {
  idCounter += 1;
  return {
    id: `artifact-${idCounter}`,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
  };
}

describe("ArtifactTabs", () => {
  it("shows the empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText(/No artifacts yet.*run hasn't produced any output/i),
    ).toBeDefined();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders only tabs for artifact types that are present", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", {}), makeArtifact("Review", {})]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Plan Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
  });

  it("defaults the active tab to the first matching entry in TABS order, regardless of artifacts array order", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Review", {}), makeArtifact("Plan", {})]}
      />,
    );
    // Plan comes before Review in TABS, so it should be the active/default tab
    expect(screen.getByTestId("plan-view")).toBeDefined();
    expect(screen.queryByTestId("review-view")).toBeNull();
  });

  it("switches the active content when a different tab is clicked", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", { x: 1 }), makeArtifact("Review", { y: 2 })]}
      />,
    );
    expect(screen.getByTestId("plan-view")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));

    expect(screen.queryByTestId("plan-view")).toBeNull();
    expect(screen.getByTestId("review-view")).toBeDefined();
    expect(screen.getByTestId("review-view").textContent).toBe('{"y":2}');
  });

  it("applies active styling to the selected tab button and not to others", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", {}), makeArtifact("Review", {})]}
      />,
    );
    const planBtn = screen.getByRole("button", { name: "Plan" });
    const reviewBtn = screen.getByRole("button", { name: "Code Review" });
    expect(planBtn.className).toContain("bg-accent");
    expect(reviewBtn.className).not.toContain("bg-accent");

    await userEvent.click(reviewBtn);
    expect(reviewBtn.className).toContain("bg-accent");
    expect(planBtn.className).not.toContain("bg-accent");
  });

  it("renders the Execution tab content via ExecutionReportView", () => {
    render(
      <ArtifactTabs artifacts={[makeArtifact("ExecutionReport", { score: 1 })]} />,
    );
    expect(screen.getByRole("button", { name: "Execution" })).toBeDefined();
    expect(screen.getByTestId("execution-view").textContent).toBe('{"score":1}');
  });

  it("renders the PlanReview and Review tabs both through ReviewView", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("PlanReview", { a: 1 })]}
      />,
    );
    expect(screen.getByTestId("review-view").textContent).toBe('{"a":1}');
  });

  it("shows 'No dispositions recorded' when a PlanRevision artifact has an empty dispositions array", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("PlanRevision", { dispositions: [] })]}
      />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders PlanRevision dispositions with per-status styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "F1", status: "accepted", rationale: "Looks good" },
              { findingId: "F2", status: "dismissed", rationale: "Not applicable" },
              {
                findingId: "F3",
                status: "partially_incorporated",
                rationale: "Partly done",
              },
              { findingId: "F4", status: "unknown_status", rationale: "???" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    // underscores are replaced with spaces for display
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
    expect(screen.getByText("Looks good")).toBeDefined();
  });

  it("renders Remediation resolutions with per-status styling and the default executionVersion reference", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "R1", status: "accepted", action: "Fixed", rationale: "ok" },
              { findingId: "R2", status: "rejected", action: "Won't fix", rationale: "n/a" },
              { findingId: "R3", status: "deferred", action: "Later", rationale: "later" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("R1")).toBeDefined();
    expect(screen.getByText("Fixed")).toBeDefined();
    expect(screen.getByText("R2")).toBeDefined();
    expect(screen.getByText("R3")).toBeDefined();
    // Default executionVersion fallback is 2 when executionReport is absent
    expect(screen.getByText(/v\s*2\s*report/)).toBeDefined();
  });

  it("references the given executionReport.executionVersion in the Remediation note", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [],
            executionReport: { executionVersion: 5 },
          }),
        ]}
      />,
    );
    expect(screen.getByText(/v\s*5\s*report/)).toBeDefined();
  });

  it("renders multiple RejectionContext artifacts sorted descending by version", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("RejectionContext", { planVersion: 1, feedback: "First", source: "api" }, 1),
          makeArtifact("RejectionContext", { planVersion: 3, feedback: "Third", source: "linear" }, 3),
          makeArtifact("RejectionContext", { planVersion: 2, feedback: "Second", source: "api" }, 2),
        ]}
      />,
    );
    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings.map((h) => h.textContent)).toEqual([
      "Plan V3 Rejection",
      "Plan V2 Rejection",
      "Plan V1 Rejection",
    ]);
    expect(screen.getByText("Third")).toBeDefined();
    expect(screen.getByText("linear")).toBeDefined();
  });

  it("shows 'No rejection feedback recorded' when the rejection tab stays active but its artifacts are removed", async () => {
    const rejection = makeArtifact(
      "RejectionContext",
      { planVersion: 1, feedback: "Feedback", source: "api" },
      1,
    );
    const plan = makeArtifact("Plan", {});
    const { rerender } = render(<ArtifactTabs artifacts={[plan, rejection]} />);

    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));
    expect(screen.getByText("Feedback")).toBeDefined();

    // Remove the rejection artifact but keep Plan present, so the tab strip
    // drops "Rejection Feedback" while the activeTab state still points at it
    // (component state does not reset the active tab when artifacts change).
    rerender(<ArtifactTabs artifacts={[plan]} />);

    expect(screen.queryByRole("button", { name: "Rejection Feedback" })).toBeNull();
    expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
  });

  it("shows 'No data available' when the active tab's artifact disappears via rerender but other tabs remain", async () => {
    const plan = makeArtifact("Plan", {});
    const review = makeArtifact("Review", {});
    const { rerender } = render(<ArtifactTabs artifacts={[plan, review]} />);

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByTestId("review-view")).toBeDefined();

    // Remove the Review artifact but keep Plan, so availableTabs no longer
    // includes "Code Review" yet activeTab state still points at it.
    rerender(<ArtifactTabs artifacts={[plan]} />);

    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
    expect(screen.getByText("No data available")).toBeDefined();
  });

  it("renders the Rejection Feedback tab as the sole tab when it is the only artifact type present", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact(
            "RejectionContext",
            { planVersion: 1, feedback: "Only feedback", source: "api" },
            1,
          ),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Rejection Feedback" })).toBeDefined();
    expect(screen.getByText("Only feedback")).toBeDefined();
  });
});
