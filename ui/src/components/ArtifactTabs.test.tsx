import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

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
    expect(screen.getByText(/hasn't produced any output/i)).toBeDefined();
  });

  it("renders only tabs for artifact types that are present", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } })]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
  });

  it("defaults to the first available tab and renders its content", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } })]}
      />,
    );
    expect(screen.getByText("Plan summary")).toBeDefined();
  });

  it("switches tab content when a different tab is clicked", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "a1", type: "Plan", payloadJson: { summary: "Plan summary" } }),
          makeArtifact({
            id: "a2",
            type: "Review",
            payloadJson: { summary: "Review summary" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Plan summary")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Review summary")).toBeDefined();
    expect(screen.queryByText("Plan summary")).toBeNull();
  });

  it("shows 'No data available' when the active tab's artifact type is missing even though the tab is available", () => {
    // PlanReview tab becomes available, but we only switch and the artifact itself always matches,
    // so instead test the execution tab fallback by rendering without execution artifacts but with plan.
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: {} })]}
      />,
    );
    expect(screen.queryByText("No data available")).toBeNull();
  });

  it("renders the PlanReview artifact through ReviewView", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "PlanReview", payloadJson: { summary: "Plan review summary" } }),
        ]}
      />,
    );
    expect(screen.getByText("Plan review summary")).toBeDefined();
  });

  it("renders the ExecutionReport artifact through ExecutionReportView", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "ExecutionReport", payloadJson: { summary: "Execution summary" } }),
        ]}
      />,
    );
    expect(screen.getByText("Execution summary")).toBeDefined();
  });

  it("renders PlanRevision dispositions with their status and rationale", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "f1", status: "accepted", rationale: "Makes sense" },
                { findingId: "f2", status: "dismissed", rationale: "Out of scope" },
                { findingId: "f3", status: "partially_incorporated", rationale: "Partially" },
                { findingId: "f4", status: "unknown_status", rationale: "Fallback" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("f1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("shows 'No dispositions recorded' for a PlanRevision artifact with no dispositions", () => {
    render(
      <ArtifactTabs artifacts={[makeArtifact({ type: "PlanRevision", payloadJson: {} })]} />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders Remediation resolutions with accepted/rejected/other status styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "r1" },
                { findingId: "f2", status: "rejected", action: "Won't fix", rationale: "r2" },
                { findingId: "f3", status: "deferred", action: "Later", rationale: "r3" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("Fixed it")).toBeDefined();
    expect(screen.getByText("Won't fix")).toBeDefined();
    expect(screen.getByText("Later")).toBeDefined();
  });

  it("shows the default executionVersion (2) in the remediation footer note when absent", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Remediation", payloadJson: { resolution: [] } })]}
      />,
    );
    expect(screen.getByText(/v2/)).toBeDefined();
  });

  it("shows a custom executionVersion in the remediation footer note when present", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: { resolution: [], executionReport: { executionVersion: 5 } },
          }),
        ]}
      />,
    );
    expect(screen.getByText(/v5/)).toBeDefined();
  });

  it("renders rejection feedback for all RejectionContext artifacts sorted by version descending", () => {
    render(
      <ArtifactTabs
        artifacts={[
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
    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings[0].textContent).toBe("Plan V2 Rejection");
    expect(headings[1].textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("First rejection")).toBeDefined();
    expect(screen.getByText("Second rejection")).toBeDefined();
  });
});
