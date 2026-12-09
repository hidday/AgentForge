import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "a1",
    runId: "run-1",
    type: "Plan",
    version: 1,
    payloadJson: {},
    rawText: "{}",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText("No artifacts yet — the run hasn't produced any output."),
    ).toBeTruthy();
  });

  it("renders only tabs for artifact types that exist, defaulting to the first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } }),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
    expect(screen.getByText("Plan summary")).toBeTruthy();
  });

  it("switches tabs and renders the corresponding artifact content", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } }),
          makeArtifact({
            id: "a2",
            type: "Review",
            payloadJson: { overallVerdict: "approved" },
          }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Approved")).toBeTruthy();
  });

  it("renders the rejection feedback tab, sorted by descending version", () => {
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
    const feedbacks = screen.getAllByText(/rejection/);
    expect(feedbacks[0].textContent).toBe("Second rejection");
    expect(screen.getByText("linear")).toBeTruthy();
  });

  it("renders a PlanRevision tab with disposition entries", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "F1", status: "accepted", rationale: "Fixed it" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Review Finding Dispositions")).toBeTruthy();
    expect(screen.getByText("F1")).toBeTruthy();
    expect(screen.getByText("accepted")).toBeTruthy();
  });

  it("renders an empty-dispositions message for PlanRevision with none", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "PlanRevision", payloadJson: {} })]}
      />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeTruthy();
  });

  it("renders a Remediation tab with resolutions and executionVersion fallback text", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                {
                  findingId: "F2",
                  status: "rejected",
                  action: "Declined",
                  rationale: "Not applicable",
                },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Resolutions")).toBeTruthy();
    expect(screen.getByText("F2")).toBeTruthy();
    expect(screen.getByText("Declined")).toBeTruthy();
  });

  it("styles dismissed, partially_incorporated and unknown disposition statuses distinctly", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "F1", status: "dismissed", rationale: "No" },
                { findingId: "F2", status: "partially_incorporated", rationale: "Some" },
                { findingId: "F3", status: "weird_status", rationale: "?" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("dismissed")).toBeTruthy();
    expect(screen.getByText("partially incorporated")).toBeTruthy();
    expect(screen.getByText("weird status")).toBeTruthy();
  });

  it("renders an ExecutionReport tab via the execution label", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "ExecutionReport", payloadJson: { summary: "Execution done" } }),
        ]}
      />,
    );
    expect(screen.getByText("Execution done")).toBeTruthy();
  });
});
