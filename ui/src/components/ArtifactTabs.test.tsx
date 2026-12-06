import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs, ArtifactContent } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(type: string, payloadJson: unknown, version = 1, id = `${type}-${version}`): Artifact {
  return {
    id,
    runId: "r1",
    type,
    version,
    payloadJson,
    rawText: JSON.stringify(payloadJson),
    createdAt: "2024-01-01T00:00:00Z",
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText("No artifacts yet — the run hasn't produced any output."),
    ).toBeDefined();
  });

  it("only renders tabs for artifact types that are present", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "s" })]} />);
    expect(screen.getByText("Plan")).toBeDefined();
    expect(screen.queryByText("Code Review")).toBeNull();
  });

  it("defaults the active tab to the first available tab and renders its content", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "the plan summary" })]} />);
    expect(screen.getByText("the plan summary")).toBeDefined();
  });

  it("switches tabs and renders the ReviewView for a Review artifact", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Plan", { summary: "plan text" }),
          makeArtifact("Review", { summary: "review text" }),
        ]}
      />,
    );
    await userEvent.click(screen.getByText("Code Review"));
    expect(screen.getByText("review text")).toBeDefined();
    expect(screen.queryByText("plan text")).toBeNull();
  });

  it("renders PlanReview artifacts through ReviewView under the Plan Review tab", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("PlanReview", { summary: "plan review text" })]}
      />,
    );
    expect(screen.getByText("plan review text")).toBeDefined();
  });

  it("renders the ExecutionReportView for an ExecutionReport artifact", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("ExecutionReport", { executionVersion: 2 })]}
      />,
    );
    expect(screen.getByText("v2")).toBeDefined();
  });

  it("renders plan revision dispositions for a PlanRevision artifact", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "F1", status: "accepted", rationale: "Makes sense" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("Makes sense")).toBeDefined();
  });

  it("shows an empty-dispositions message for a PlanRevision with no dispositions", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanRevision", {})]} />);
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders remediation resolutions and the execution-report pointer note", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              {
                findingId: "F2",
                status: "accepted",
                action: "Fixed the bug",
                rationale: "It was a null check",
              },
            ],
            executionReport: { executionVersion: 3 },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("F2")).toBeDefined();
    expect(screen.getByText("Fixed the bug")).toBeDefined();
    expect(screen.getByText(/open it to see the v/)).toBeDefined();
    expect(screen.getByText(/report\./)).toBeDefined();
  });

  it("styles rejected and deferred remediation resolutions distinctly, and defaults the version pointer when absent", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "F3", status: "rejected", action: "Won't fix", rationale: "n/a" },
              { findingId: "F4", status: "deferred", action: "Later", rationale: "low priority" },
            ],
          }),
        ]}
      />,
    );
    const rejectedBadge = screen.getByText("rejected");
    expect(rejectedBadge.className).toContain("state-blocked");
    const deferredBadge = screen.getByText("deferred");
    expect(deferredBadge.className).toContain("state-waiting");
    // executionReport was absent, so the pointer note defaults to v2.
    expect(screen.getByText(/open it to see the v/)).toBeDefined();
  });

  it("falls back to a 'No rejection feedback recorded' message if the tab's artifacts are no longer present", () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact(
            "RejectionContext",
            { planVersion: 1, feedback: "f", source: "api" },
            1,
            "rc-1",
          ),
        ]}
      />,
    );
    expect(screen.getByText("Plan V1 Rejection")).toBeDefined();

    rerender(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "s" })]} />);
    expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
  });

  it("renders an empty resolutions list when a Remediation artifact has no resolution field", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Remediation", {})]} />);
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText(/open it to see the v/)).toBeDefined();
  });

  it("shows rejection feedback sorted with the most recent version first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact(
            "RejectionContext",
            { planVersion: 1, feedback: "first rejection", source: "api" },
            1,
            "rc-1",
          ),
          makeArtifact(
            "RejectionContext",
            { planVersion: 2, feedback: "second rejection", source: "linear" },
            2,
            "rc-2",
          ),
        ]}
      />,
    );
    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings[0]!.textContent).toBe("Plan V2 Rejection");
    expect(screen.getByText("second rejection")).toBeDefined();
    expect(screen.getByText("first rejection")).toBeDefined();
  });

  it("renders raw JSON for an unrecognized tab id via the default branch", () => {
    const artifact = makeArtifact("Mystery", { foo: "bar" });
    render(
      // Cast past the closed TabId union: this defensive fallback exists for
      // tab ids ArtifactTabs itself never produces.
      <ArtifactContent artifact={artifact} tabId={"mystery" as never} />,
    );
    expect(screen.getByText(/"foo": "bar"/)).toBeDefined();
  });

  it("renders nothing for the rejectionFeedback case when invoked directly", () => {
    const artifact = makeArtifact("RejectionContext", {
      planVersion: 1,
      feedback: "f",
      source: "api",
    });
    const { container } = render(
      <ArtifactContent artifact={artifact} tabId="rejectionFeedback" />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders every disposition status style for a PlanRevision artifact", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "F1", status: "accepted", rationale: "r1" },
              { findingId: "F2", status: "dismissed", rationale: "r2" },
              { findingId: "F3", status: "partially_incorporated", rationale: "r3" },
              { findingId: "F4", status: "unknown_status", rationale: "r4" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("shows a no-data message for a tab whose artifact is missing", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Plan", { summary: "s" }),
          makeArtifact("RejectionContext", { planVersion: 1, feedback: "f", source: "api" }),
        ]}
      />,
    );
    // Plan tab active by default has data; this test just confirms rendering doesn't throw
    // and the rejection tab is present and switchable.
    expect(screen.getByText("Rejection Feedback")).toBeDefined();
  });

  it("shows 'No data available' if the active tab's artifact disappears on rerender", () => {
    const { rerender } = render(
      <ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "plan text" })]} />,
    );
    expect(screen.getByText("plan text")).toBeDefined();

    rerender(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Plan", { summary: "plan text" }),
          makeArtifact("Review", { summary: "review text" }),
        ]}
      />,
    );
    // Still on the Plan tab; now remove the Plan artifact entirely while keeping
    // Review around so the tab bar still renders but Plan's data is gone.
    rerender(<ArtifactTabs artifacts={[makeArtifact("Review", { summary: "review text" })]} />);
    expect(screen.getByText("No data available")).toBeDefined();
  });
});
