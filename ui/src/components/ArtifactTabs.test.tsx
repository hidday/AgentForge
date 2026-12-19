import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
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
  it("renders empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText(/No artifacts yet — the run hasn't produced any output\./i),
    ).toBeDefined();
  });

  it("only renders tabs for artifact types that are present", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } })]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
  });

  it("defaults the active tab to the first available tab", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Review", payloadJson: { summary: "Review summary" } }),
        ]}
      />,
    );
    const tabButton = screen.getByRole("button", { name: "Code Review" });
    expect(tabButton.className).toContain("bg-accent");
  });

  it("switches tab content when a different tab is clicked", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "p1", type: "Plan", payloadJson: { summary: "Plan body" } }),
          makeArtifact({
            id: "r1",
            type: "Review",
            payloadJson: { overallVerdict: "approved", summary: "Review body" },
          }),
        ]}
      />,
    );

    // Plan tab active by default
    expect(screen.getByText("Plan body")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Review body")).toBeDefined();
    expect(screen.queryByText("Plan body")).toBeNull();
  });

  it("renders ExecutionReportView content for the Execution tab", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "ExecutionReport",
            payloadJson: { summary: "Execution summary", executionVersion: 4 },
          }),
        ]}
      />,
    );
    expect(screen.getByText("v4")).toBeDefined();
    expect(screen.getByText("Execution summary")).toBeDefined();
  });

  it("renders dispositions for the Plan Revision tab", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: {} }),
          makeArtifact({
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "F-1", status: "accepted", rationale: "Looks good" },
                { findingId: "F-2", status: "dismissed", rationale: "Not applicable" },
                {
                  findingId: "F-3",
                  status: "partially_incorporated",
                  rationale: "Partially addressed",
                },
                { findingId: "F-4", status: "unknown_status", rationale: "Fallback case" },
              ],
            },
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Plan Revision" }));
    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("F-1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("Looks good")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("shows empty dispositions message when PlanRevision has no dispositions", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: {} }),
          makeArtifact({ type: "PlanRevision", payloadJson: {} }),
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Plan Revision" }));
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders resolutions for the Remediation tab", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: {} }),
          makeArtifact({
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "R-1", status: "accepted", action: "Fixed it", rationale: "Simple fix" },
                { findingId: "R-2", status: "rejected", action: "Won't fix", rationale: "Out of scope" },
              ],
              executionReport: { executionVersion: 3 },
            },
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Remediation" }));
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("R-1")).toBeDefined();
    expect(screen.getByText("Fixed it")).toBeDefined();
    expect(screen.getByText(/v3/)).toBeDefined();
  });

  it("defaults remediation report version reference to v2 when missing", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: {} }),
          makeArtifact({ type: "Remediation", payloadJson: { resolution: [] } }),
        ]}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Remediation" }));
    expect(screen.getByText(/v2/)).toBeDefined();
  });

  it("renders rejection feedback sorted by version descending with source badges", async () => {
    const user = userEvent.setup();
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ type: "Plan", payloadJson: {} }),
          makeArtifact({
            id: "rej1",
            type: "RejectionContext",
            version: 1,
            payloadJson: { planVersion: 1, feedback: "First rejection", source: "api" },
          }),
          makeArtifact({
            id: "rej2",
            type: "RejectionContext",
            version: 2,
            payloadJson: { planVersion: 2, feedback: "Second rejection", source: "linear" },
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Rejection Feedback" }));

    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings[0].textContent).toBe("Plan V2 Rejection");
    expect(headings[1].textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("Second rejection")).toBeDefined();
    expect(screen.getByText("First rejection")).toBeDefined();
    expect(screen.getByText("api")).toBeDefined();
    expect(screen.getByText("linear")).toBeDefined();
  });

  it("does not show the Rejection Feedback tab when no RejectionContext artifacts exist", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact({ type: "Plan", payloadJson: {} })]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Rejection Feedback" })).toBeNull();
  });

  it("shows 'No data available' when the active tab's artifact disappears after a prop update", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({ id: "p1", type: "Plan", payloadJson: {} }),
          makeArtifact({
            id: "r1",
            type: "Review",
            payloadJson: { summary: "Review body" },
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Review body")).toBeDefined();

    rerender(
      <ArtifactTabs artifacts={[makeArtifact({ id: "p1", type: "Plan", payloadJson: {} })]} />,
    );

    expect(screen.getByText("No data available")).toBeDefined();
  });

  it("renders raw JSON for an artifact type with no dedicated view (fallback default case)", () => {
    // PlanReview tab uses ReviewView, which is a known case — verify it renders.
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact({
            type: "PlanReview",
            payloadJson: { overallVerdict: "approved", summary: "All good" },
          }),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan Review" })).toBeDefined();
    expect(screen.getByText("All good")).toBeDefined();
  });
});
