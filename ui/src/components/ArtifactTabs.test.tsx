import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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

import { ArtifactTabs } from "./ArtifactTabs.tsx";

function makeArtifact(
  type: string,
  payloadJson: unknown,
  id: string,
  version = 1,
): Artifact {
  return {
    id,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
  };
}

describe("ArtifactTabs", () => {
  it("shows the 'no artifacts yet' empty state when artifacts is empty", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(screen.getByText(/No artifacts yet/i)).toBeDefined();
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull();
  });

  it("only renders tabs for artifact types that are present", () => {
    const artifacts = [makeArtifact("Plan", { summary: "s" }, "a1")];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
  });

  it("defaults the active tab to the first available tab and renders its content", () => {
    const artifacts = [
      makeArtifact("Plan", { summary: "plan summary" }, "a1"),
      makeArtifact("Review", { overallVerdict: "approved" }, "a2"),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByTestId("plan-view")).toBeDefined();
    expect(screen.queryByTestId("review-view")).toBeNull();
  });

  it("applies active styling to the selected tab and switches content and styling on click", async () => {
    const artifacts = [
      makeArtifact("Plan", { summary: "plan summary" }, "a1"),
      makeArtifact("Review", { overallVerdict: "approved" }, "a2"),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    const planTab = screen.getByRole("button", { name: "Plan" });
    const reviewTab = screen.getByRole("button", { name: "Code Review" });
    expect(planTab.className).toContain("bg-accent");
    expect(reviewTab.className).not.toContain("bg-accent");

    await userEvent.click(reviewTab);

    expect(screen.getByTestId("review-view")).toBeDefined();
    expect(screen.queryByTestId("plan-view")).toBeNull();
    expect(reviewTab.className).toContain("bg-accent");
    expect(planTab.className).not.toContain("bg-accent");
  });

  it("renders the execution report tab content", async () => {
    const artifacts = [
      makeArtifact("Plan", { summary: "s" }, "a1"),
      makeArtifact("ExecutionReport", { summary: "exec summary" }, "a2"),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    await userEvent.click(screen.getByRole("button", { name: "Execution" }));
    expect(screen.getByTestId("execution-view")).toBeDefined();
  });

  it("renders plan revision dispositions for the PlanRevision tab", async () => {
    const artifacts = [
      makeArtifact(
        "PlanRevision",
        {
          dispositions: [
            { findingId: "F1", status: "accepted", rationale: "Makes sense" },
          ],
        },
        "a1",
      ),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("Makes sense")).toBeDefined();
  });

  it("styles each disposition status distinctly, including the unrecognized-status fallback", () => {
    const artifacts = [
      makeArtifact(
        "PlanRevision",
        {
          dispositions: [
            { findingId: "F1", status: "accepted", rationale: "r1" },
            { findingId: "F2", status: "dismissed", rationale: "r2" },
            { findingId: "F3", status: "partially_incorporated", rationale: "r3" },
            { findingId: "F4", status: "pending", rationale: "r4" },
          ],
        },
        "a1",
      ),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByText("accepted").className).toContain("state-done");
    expect(screen.getByText("dismissed").className).toContain("state-blocked");
    // Underscores in the status are rendered as spaces.
    const partial = screen.getByText("partially incorporated");
    expect(partial.className).toContain("state-waiting");
    const pending = screen.getByText("pending");
    expect(pending.className).toContain("surface-hover");
  });

  it("shows 'No dispositions recorded' when a PlanRevision has none", () => {
    const artifacts = [makeArtifact("PlanRevision", { dispositions: [] }, "a1")];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByText(/No dispositions recorded/i)).toBeDefined();
  });

  it("renders remediation resolutions for the Remediation tab, styled by status", () => {
    const artifacts = [
      makeArtifact(
        "Remediation",
        {
          resolution: [
            { findingId: "F2", status: "rejected", action: "No change", rationale: "Out of scope" },
            { findingId: "F3", status: "accepted", action: "Fixed", rationale: "Done" },
            { findingId: "F4", status: "pending", action: "TBD", rationale: "Waiting" },
          ],
        },
        "a1",
      ),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.getByText("F2")).toBeDefined();
    expect(screen.getByText("rejected").className).toContain("state-blocked");
    expect(screen.getByText("No change")).toBeDefined();
    expect(screen.getByText("Out of scope")).toBeDefined();
    expect(screen.getByText("accepted").className).toContain("state-done");
    expect(screen.getByText("pending").className).toContain("state-waiting");
  });

  it("shows the execution report's version number in the remediation footer when present, else defaults to v2", () => {
    const withVersion = [
      makeArtifact(
        "Remediation",
        { resolution: [], executionReport: { executionVersion: 3 } },
        "a1",
      ),
    ];
    const { rerender } = render(<ArtifactTabs artifacts={withVersion} />);
    expect(screen.getByText(/the v3/)).toBeDefined();

    const withoutVersion = [makeArtifact("Remediation", { resolution: [] }, "a1")];
    rerender(<ArtifactTabs artifacts={withoutVersion} />);
    expect(screen.getByText(/the v2/)).toBeDefined();
  });

  it("collects and sorts multiple RejectionContext artifacts by version descending", () => {
    const artifacts = [
      makeArtifact(
        "RejectionContext",
        { planVersion: 1, feedback: "First rejection", source: "api" },
        "a1",
        1,
      ),
      makeArtifact(
        "RejectionContext",
        { planVersion: 2, feedback: "Second rejection", source: "linear" },
        "a2",
        2,
      ),
    ];
    render(<ArtifactTabs artifacts={artifacts} />);

    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings.map((h) => h.textContent)).toEqual([
      "Plan V2 Rejection",
      "Plan V1 Rejection",
    ]);
    expect(screen.getByText("Second rejection")).toBeDefined();
    expect(screen.getByText("First rejection")).toBeDefined();
  });

  it("excludes tabs with no matching artifact from the tab bar entirely", () => {
    const artifacts = [makeArtifact("Review", { overallVerdict: "approved" }, "a1")];
    render(<ArtifactTabs artifacts={artifacts} />);

    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.getByTestId("review-view")).toBeDefined();
  });
});
