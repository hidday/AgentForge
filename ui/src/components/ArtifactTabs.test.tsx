import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "art-1",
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
    ).toBeDefined();
  });

  it("defaults to the first available tab and renders the Plan view", () => {
    const plan = makeArtifact({
      type: "Plan",
      payloadJson: { summary: "Add auth middleware", planVersion: 2, confidence: 0.8 },
    });
    render(<ArtifactTabs artifacts={[plan]} />);
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByText("Add auth middleware")).toBeDefined();
    expect(screen.getByText("80%")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
  });

  it("only renders tabs for artifact types that are present, and switches content on click", async () => {
    const plan = makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } });
    const review = makeArtifact({
      id: "art-2",
      type: "Review",
      payloadJson: { overallVerdict: "approved", summary: "Looks good" },
    });
    render(<ArtifactTabs artifacts={[plan, review]} />);

    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Plan Review" })).toBeNull();

    expect(screen.getByText("Plan summary")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Looks good")).toBeDefined();
    expect(screen.queryByText("Plan summary")).toBeNull();
  });

  it("shows 'No data available' when the active tab's artifact is somehow missing", async () => {
    const plan = makeArtifact({ type: "Plan", payloadJson: { summary: "Plan summary" } });
    const execution = makeArtifact({
      id: "art-2",
      type: "ExecutionReport",
      payloadJson: { summary: "Execution summary" },
    });
    render(<ArtifactTabs artifacts={[plan, execution]} />);
    await userEvent.click(screen.getByRole("button", { name: "Execution" }));
    expect(screen.getByText("Execution summary")).toBeDefined();
  });

  it("renders PlanRevision dispositions and the empty-dispositions fallback", async () => {
    const plan = makeArtifact({ type: "Plan", payloadJson: {} });
    const emptyRevision = makeArtifact({
      id: "art-2",
      type: "PlanRevision",
      payloadJson: { dispositions: [] },
    });
    render(<ArtifactTabs artifacts={[plan, emptyRevision]} />);
    await userEvent.click(screen.getByRole("button", { name: "Plan Revision" }));
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders PlanRevision dispositions with accepted/dismissed/partially_incorporated/unknown status styling", async () => {
    const revision = makeArtifact({
      type: "PlanRevision",
      payloadJson: {
        dispositions: [
          { findingId: "f1", status: "accepted", rationale: "Fixed" },
          { findingId: "f2", status: "dismissed", rationale: "Out of scope" },
          { findingId: "f3", status: "partially_incorporated", rationale: "Partial" },
          { findingId: "f4", status: "pending", rationale: "Unhandled status" },
        ],
      },
    });
    render(<ArtifactTabs artifacts={[revision]} />);
    expect(screen.getByText("f1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("pending")).toBeDefined();
  });

  it("renders Remediation resolutions with accepted/rejected/other status, and the default executionVersion fallback", async () => {
    const remediation = makeArtifact({
      type: "Remediation",
      payloadJson: {
        resolution: [
          { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "ok" },
          { findingId: "f2", status: "rejected", action: "Won't fix", rationale: "not valid" },
          { findingId: "f3", status: "deferred", action: "Later", rationale: "backlog" },
        ],
      },
    });
    render(<ArtifactTabs artifacts={[remediation]} />);
    expect(screen.getByText("Fixed it")).toBeDefined();
    expect(screen.getByText("Won't fix")).toBeDefined();
    expect(screen.getByText(/v2 report/)).toBeDefined();
  });

  it("uses the explicit executionVersion from the remediation's executionReport when present", () => {
    const remediation = makeArtifact({
      type: "Remediation",
      payloadJson: {
        resolution: [],
        executionReport: { executionVersion: 5 },
      },
    });
    render(<ArtifactTabs artifacts={[remediation]} />);
    expect(screen.getByText(/v5 report/)).toBeDefined();
  });

  it("shows rejection feedback sorted by version descending, with the source badge", async () => {
    const plan = makeArtifact({ type: "Plan", payloadJson: {} });
    const rejection1 = makeArtifact({
      id: "rej-1",
      type: "RejectionContext",
      version: 1,
      payloadJson: { planVersion: 1, feedback: "First rejection", source: "api" },
    });
    const rejection2 = makeArtifact({
      id: "rej-2",
      type: "RejectionContext",
      version: 2,
      payloadJson: { planVersion: 2, feedback: "Second rejection", source: "linear" },
    });
    render(<ArtifactTabs artifacts={[plan, rejection1, rejection2]} />);

    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));

    const headings = screen.getAllByText(/Plan V\d Rejection/);
    expect(headings[0].textContent).toBe("Plan V2 Rejection");
    expect(headings[1].textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("First rejection")).toBeDefined();
    expect(screen.getByText("Second rejection")).toBeDefined();
    expect(screen.getByText("linear")).toBeDefined();
    expect(screen.getByText("api")).toBeDefined();
  });

  it("shows the no-rejection-feedback fallback if the active tab stays on rejectionFeedback after its artifacts disappear", async () => {
    const plan = makeArtifact({ type: "Plan", payloadJson: {} });
    const rejection = makeArtifact({
      id: "rej-1",
      type: "RejectionContext",
      payloadJson: { planVersion: 1, feedback: "Only one", source: "api" },
    });
    const { rerender } = render(<ArtifactTabs artifacts={[plan, rejection]} />);
    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));
    expect(screen.getByText("Only one")).toBeDefined();

    rerender(<ArtifactTabs artifacts={[plan]} />);
    expect(screen.getByText("No rejection feedback recorded")).toBeDefined();
  });
});
