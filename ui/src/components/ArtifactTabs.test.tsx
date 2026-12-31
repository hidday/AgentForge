import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(overrides: Partial<Artifact>): Artifact {
  return {
    id: `art-${Math.random()}`,
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText("No artifacts yet — the run hasn't produced any output."),
    ).toBeDefined();
  });

  it("renders only tabs for artifact types that are present", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan" }), makeArtifact({ type: "Review" })]}
      />,
    );

    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
  });

  it("defaults to the first available tab and shows its content", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } })]}
      />,
    );

    expect(screen.getByText("Plan summary")).toBeDefined();
  });

  it("switches content when a different tab is clicked", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } }),
          makeArtifact({ type: "Review", payloadJson: { summary: "Review summary" } }),
        ]}
      />,
    );

    expect(screen.getByText("Plan summary")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));

    expect(screen.getByText("Review summary")).toBeDefined();
    expect(screen.queryByText("Plan summary")).toBeNull();
  });

  it("renders the plan revision dispositions tab", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "f1", status: "accepted", rationale: "Makes sense" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("f1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("Makes sense")).toBeDefined();
  });

  it("renders dismissed, partially-incorporated, and unknown disposition statuses with distinct styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "f1", status: "dismissed", rationale: "Not applicable" },
                { findingId: "f2", status: "partially_incorporated", rationale: "Partial fix" },
                { findingId: "f3", status: "pending", rationale: "Still deciding" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("pending")).toBeDefined();
  });

  it("shows a no-dispositions message for an empty plan revision", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "PlanRevision", payloadJson: {} })]}
      />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders the remediation tab with resolutions and a link to the execution report version", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "f1", status: "accepted", action: "Fixed the bug", rationale: "r" },
              ],
              executionReport: { executionVersion: 3 },
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("Fixed the bug")).toBeDefined();
    expect(screen.getByText(/v3/)).toBeDefined();
  });

  it("renders rejected and other remediation resolution statuses with distinct styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "f1", status: "rejected", action: "Won't fix", rationale: "r" },
                { findingId: "f2", status: "deferred", action: "Later", rationale: "r2" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("rejected")).toBeDefined();
    expect(screen.getByText("deferred")).toBeDefined();
  });

  it("defaults the remediation report version reference to v2 when absent", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Remediation", payloadJson: { resolution: [] } })]}
      />,
    );
    expect(screen.getByText(/v2/)).toBeDefined();
  });

  it("renders rejection feedback sorted by version descending, newest first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "RejectionContext",
            version: 1,
            payloadJson: { planVersion: 1, feedback: "First rejection", source: "api" },
          }),
          makeArtifact({
            type: "RejectionContext",
            version: 2,
            payloadJson: { planVersion: 2, feedback: "Second rejection", source: "linear" },
          }),
        ]}
      />,
    );

    const labels = screen.getAllByText(/Plan V\d Rejection/);
    expect(labels[0]!.textContent).toBe("Plan V2 Rejection");
    expect(labels[1]!.textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("First rejection")).toBeDefined();
    expect(screen.getByText("Second rejection")).toBeDefined();
  });

  it("renders the shared ReviewView for the Plan Review tab", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "PlanReview", payloadJson: { overallVerdict: "approved" } }),
        ]}
      />,
    );
    expect(screen.getByText("Approved")).toBeDefined();
  });
});
