import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(overrides: Partial<Artifact> & { type: string }): Artifact {
  return {
    id: `artifact-${overrides.type}-${overrides.version ?? 1}`,
    runId: "run-1",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("shows the empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText(/No artifacts yet — the run hasn't produced any output/),
    ).toBeDefined();
  });

  it("renders only the tabs with matching artifacts, defaulting to the first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "A plan summary" } }),
          makeArtifact({ type: "ExecutionReport", payloadJson: { summary: "An exec summary" } }),
        ]}
      />,
    );

    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Execution" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
    // Plan tab is active by default and its content is shown.
    expect(screen.getByText(/A plan summary/)).toBeDefined();
    expect(screen.queryByText(/An exec summary/)).toBeNull();
  });

  it("switches tabs and shows the corresponding artifact content", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "A plan summary" } }),
          makeArtifact({ type: "ExecutionReport", payloadJson: { summary: "An exec summary" } }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Execution" }));

    expect(screen.getByText(/An exec summary/)).toBeDefined();
    expect(screen.queryByText(/A plan summary/)).toBeNull();
  });

  it("renders the Code Review tab using ReviewView for a Review artifact", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Review",
            payloadJson: { overallVerdict: "approved", summary: "Looks good" },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Approved")).toBeDefined();
    expect(screen.getByText("Looks good")).toBeDefined();
  });

  it("renders PlanRevision dispositions with status styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "F1", status: "accepted", rationale: "Makes sense" },
                { findingId: "F2", status: "dismissed", rationale: "Not applicable" },
                { findingId: "F3", status: "partially_incorporated", rationale: "Some of it" },
                { findingId: "F4", status: "unknown_status", rationale: "Fallback styling" },
              ],
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("Makes sense")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("shows 'No dispositions recorded' when the PlanRevision has an empty dispositions list", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "PlanRevision", payloadJson: {} })]}
      />,
    );

    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders Remediation resolutions with status styling and execution version note", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "F1", status: "accepted", action: "Fixed it", rationale: "r1" },
                { findingId: "F2", status: "rejected", action: "Won't fix", rationale: "r2" },
                { findingId: "F3", status: "deferred", action: "Later", rationale: "r3" },
              ],
              executionReport: { executionVersion: 3 },
            },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("Fixed it")).toBeDefined();
    expect(screen.getByText("Won't fix")).toBeDefined();
    expect(screen.getByText(/v3/).textContent).toContain("v3");
  });

  it("defaults the remediation note to v2 when no executionReport version is present", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Remediation", payloadJson: { resolution: [] } }),
        ]}
      />,
    );
    expect(screen.getByText(/v2/)).toBeDefined();
  });

  it("renders rejection feedback artifacts sorted by version descending", () => {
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

    const feedbackTexts = screen.getAllByText(/rejection$/).map((el) => el.textContent);
    expect(feedbackTexts).toEqual(["Second rejection", "First rejection"]);
    expect(screen.getByText("linear")).toBeDefined();
    expect(screen.getByText("api")).toBeDefined();
  });

  it("shows 'No data available' when the active artifact disappears after a prop update", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "plan" } }),
          makeArtifact({ type: "ExecutionReport", payloadJson: { summary: "exec" } }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Execution" }));
    expect(screen.getByText(/exec/)).toBeDefined();

    rerender(<ArtifactTabs artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "plan" } })]} />);

    expect(screen.getByText("No data available")).toBeDefined();
  });

  it("shows 'No rejection feedback recorded' when the rejection tab's artifacts disappear after a prop update", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: { summary: "plan" } }),
          makeArtifact({
            type: "RejectionContext",
            payloadJson: { planVersion: 1, feedback: "feedback", source: "api" },
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Rejection Feedback" }));
    expect(screen.getByText("feedback")).toBeDefined();

    rerender(
      <ArtifactTabs artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "plan" } })]} />,
    );

    expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
  });
});
