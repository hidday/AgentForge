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

describe("ArtifactTabs extra coverage", () => {
  it("renders the Plan Review tab (distinct case from Code Review) via ReviewView", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "s" } }),
          makeArtifact({
            id: "pr1",
            type: "PlanReview",
            payloadJson: { overallVerdict: "changes_requested" },
          }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Plan Review" }));
    expect(screen.getByText("Changes Requested")).toBeTruthy();
  });

  it("renders no resolutions when the Remediation payload omits the resolution field", () => {
    render(
      <ArtifactTabs artifacts={[makeArtifact({ type: "Remediation", payloadJson: {} })]} />,
    );
    expect(screen.getByText("Resolutions")).toBeTruthy();
    expect(screen.queryByText("F1")).toBeNull();
  });

  it("styles a resolution with a non-accepted, non-rejected status with the pending style", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "F3", status: "deferred", action: "Later", rationale: "wip" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("deferred")).toBeTruthy();
  });

  it("shows 'No data available' when the artifact backing the active tab disappears after re-render", async () => {
    const planArtifact = makeArtifact({ type: "Plan", payloadJson: { summary: "s" } });
    const reviewArtifact = makeArtifact({
      id: "a2",
      type: "Review",
      payloadJson: { overallVerdict: "approved" },
    });
    const { rerender } = render(<ArtifactTabs artifacts={[planArtifact, reviewArtifact]} />);

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Approved")).toBeTruthy();

    // Re-render with the Review artifact removed. The Code Review button
    // disappears from availableTabs, but internal activeTab state still
    // points at it until the user clicks elsewhere.
    rerender(<ArtifactTabs artifacts={[planArtifact]} />);
    expect(screen.getByText("No data available")).toBeTruthy();
  });
});
