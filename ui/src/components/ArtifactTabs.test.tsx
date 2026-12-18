import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(
  type: string,
  payloadJson: unknown,
  overrides: Partial<Artifact> = {},
): Artifact {
  return {
    id: `${type}-${Math.random()}`,
    runId: "run-1",
    type,
    version: 1,
    payloadJson,
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty state when there are no artifacts at all", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(screen.getByText(/hasn't produced any output/i)).toBeDefined();
  });

  it("only shows tabs for artifact types that are present, defaulting to the first", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", { summary: "the plan" }), makeArtifact("Review", { summary: "the review" })]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
    // Defaults to the first available tab (Plan).
    expect(screen.getByText("the plan")).toBeDefined();
  });

  it("switches tab content when a different tab is clicked", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", { summary: "the plan" }), makeArtifact("Review", { summary: "the review" })]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("the review")).toBeDefined();
    expect(screen.queryByText("the plan")).toBeNull();
  });

  it("renders the review view under the dedicated Plan Review tab", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanReview", { summary: "plan review summary" })]} />);
    expect(screen.getByText("plan review summary")).toBeDefined();
  });

  it("renders the execution report view under the Execution tab", () => {
    render(
      <ArtifactTabs artifacts={[makeArtifact("ExecutionReport", { summary: "exec summary" })]} />,
    );
    expect(screen.getByText("exec summary")).toBeDefined();
  });

  it("shows 'No data available' if the artifact backing the active tab disappears on re-render", () => {
    const { rerender } = render(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "p" })]} />);
    expect(screen.getByText("p")).toBeDefined();

    // The Plan artifact is gone, but another tab (Review) keeps the panel non-empty,
    // leaving the (now-stale) "plan" activeTab selected with nothing to show.
    rerender(<ArtifactTabs artifacts={[makeArtifact("Review", { summary: "r" })]} />);
    expect(screen.getByText("No data available")).toBeDefined();
  });

  it("shows grouped, version-descending rejection feedback entries", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact(
            "RejectionContext",
            { planVersion: 1, feedback: "first rejection", source: "api" },
            { version: 1 },
          ),
          makeArtifact(
            "RejectionContext",
            { planVersion: 2, feedback: "second rejection", source: "linear" },
            { version: 2 },
          ),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));

    const labels = screen.getAllByText(/Plan V\d Rejection/);
    expect(labels[0]!.textContent).toBe("Plan V2 Rejection");
    expect(labels[1]!.textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("first rejection")).toBeDefined();
    expect(screen.getByText("second rejection")).toBeDefined();
    expect(screen.getByText("api")).toBeDefined();
    expect(screen.getByText("linear")).toBeDefined();
  });

  it("does not show a Rejection Feedback tab when no RejectionContext artifacts exist", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "p" })]} />);
    expect(screen.queryByRole("button", { name: "Rejection Feedback" })).toBeNull();
  });

  it("shows a 'No rejection feedback recorded' fallback if its artifacts disappear while the tab is active", async () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("RejectionContext", { planVersion: 1, feedback: "fb", source: "api" }),
          makeArtifact("Plan", { summary: "p" }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));
    expect(screen.getByText("fb")).toBeDefined();

    rerender(<ArtifactTabs artifacts={[makeArtifact("Plan", { summary: "p" })]} />);
    expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
  });

  it("renders plan revision dispositions with each status style and the 'No dispositions recorded' fallback", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "f1", status: "accepted", rationale: "fixed it" },
              { findingId: "f2", status: "dismissed", rationale: "not applicable" },
              { findingId: "f3", status: "partially_incorporated", rationale: "partial fix" },
              { findingId: "f4", status: "unknown_status", rationale: "n/a" },
            ],
          }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Plan Revision" }));

    expect(screen.getByText("fixed it")).toBeDefined();
    expect(screen.getByText("not applicable")).toBeDefined();
    expect(screen.getByText("partial fix")).toBeDefined();
    expect(screen.getByText("n/a")).toBeDefined();
    // Underscore in status is replaced with a space for display.
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("shows the 'No dispositions recorded' fallback when dispositions is empty", async () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanRevision", {})]} />);
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders remediation resolutions with accepted/rejected/other status styling and the execution version note", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "f1", status: "accepted", action: "fixed", rationale: "r1" },
              { findingId: "f2", status: "rejected", action: "wontfix", rationale: "r2" },
              { findingId: "f3", status: "deferred", action: "later", rationale: "r3" },
            ],
            executionReport: { executionVersion: 3 },
          }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Remediation" }));

    expect(screen.getByText("fixed")).toBeDefined();
    expect(screen.getByText("wontfix")).toBeDefined();
    expect(screen.getByText("later")).toBeDefined();
    expect(screen.getByText(/v3 report/)).toBeDefined();
  });

  it("defaults the remediation execution version note to v2 when no executionReport is present", async () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Remediation", { resolution: [] })]} />);
    expect(screen.getByText(/v2 report/)).toBeDefined();
  });

  it("defaults remediation resolutions to an empty list when the field is absent entirely", async () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Remediation", {})]} />);
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText(/v2 report/)).toBeDefined();
  });
});
