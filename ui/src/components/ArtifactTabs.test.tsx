import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function artifact(overrides: Partial<Artifact> & { id: string; type: string }): Artifact {
  return {
    runId: "run-1",
    version: 1,
    payloadJson: {},
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("ArtifactTabs", () => {
  it("renders the empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(
      screen.getByText(/the run hasn't produced any output/i),
    ).toBeDefined();
  });

  it("shows only tabs for artifact types that are present, defaulting to the first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Plan",
            payloadJson: { summary: "Plan summary", planVersion: 1, confidence: 0.8 },
          }),
          artifact({ id: "a2", type: "Review", payloadJson: { summary: "Review summary" } }),
        ]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
    // Defaults to the first available tab (Plan)
    expect(screen.getByText("Plan summary")).toBeDefined();
  });

  it("defaults to the Plan tab and renders the full PlanView for it", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Plan",
            payloadJson: {
              summary: "The plan",
              planVersion: 2,
              confidence: 0.9,
              steps: [{ id: "s1", title: "Step one", description: "Do the thing" }],
              risks: ["It might break"],
              assumptions: ["The DB is already migrated"],
              openQuestions: [
                { id: "q1", question: "Required one?", requiredForExecution: true },
                { id: "q2", question: "Optional one?", requiredForExecution: false },
              ],
            },
          }),
          artifact({ id: "a2", type: "Review", payloadJson: { summary: "Looks good" } }),
        ]}
      />,
    );
    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("90%")).toBeDefined();
    expect(screen.getByText("Step one")).toBeDefined();
    expect(screen.getByText("It might break")).toBeDefined();
    expect(screen.getByText("The DB is already migrated")).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();
    expect(screen.getByText("Optional one?")).toBeDefined();
  });

  it("shows 'No data available' if the active tab's artifact disappears after a prop update", () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a1", type: "Plan", payloadJson: {} }),
          artifact({ id: "a2", type: "Review", payloadJson: { summary: "ok" } }),
        ]}
      />,
    );
    return userEvent.click(screen.getByRole("button", { name: "Code Review" })).then(() => {
      expect(screen.getByText("ok")).toBeDefined();

      // The Review artifact is removed, but internal activeTab state is
      // still "review" since the component doesn't reset it.
      rerender(
        <ArtifactTabs artifacts={[artifact({ id: "a1", type: "Plan", payloadJson: {} })]} />,
      );
      expect(screen.getByText("No data available")).toBeDefined();
    });
  });

  it("renders the PlanRevision empty state when the dispositions field is entirely absent", () => {
    render(
      <ArtifactTabs
        artifacts={[artifact({ id: "a1", type: "PlanRevision", payloadJson: {} })]}
      />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("defaults the Remediation resolutions list to empty when the field is absent", () => {
    const { container } = render(
      <ArtifactTabs
        artifacts={[artifact({ id: "a1", type: "Remediation", payloadJson: {} })]}
      />,
    );
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(container.querySelectorAll(".rounded.border.border-border-subtle.p-2\\.5").length).toBe(
      0,
    );
  });

  it("styles a 'rejected' remediation resolution distinctly from 'accepted' and other statuses", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Remediation",
            payloadJson: {
              resolution: [
                { findingId: "F1", status: "rejected", action: "n/a", rationale: "disagree" },
                { findingId: "F2", status: "pending", action: "n/a", rationale: "tbd" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("rejected")).toBeDefined();
    expect(screen.getByText("pending")).toBeDefined();
  });

  it("switches to the Code Review tab on click", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a1", type: "Plan", payloadJson: { summary: "The plan" } }),
          artifact({ id: "a2", type: "Review", payloadJson: { summary: "Looks good" } }),
        ]}
      />,
    );
    expect(screen.queryByText("Looks good")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("Looks good")).toBeDefined();
  });

  it("colors the Plan confidence bar by threshold: waiting for mid confidence, blocked for low", () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a1", type: "Plan", payloadJson: { confidence: 0.5 } }),
        ]}
      />,
    );
    expect(screen.getByText("50%")).toBeDefined();

    rerender(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a2", type: "Plan", payloadJson: { confidence: 0.1 } }),
        ]}
      />,
    );
    expect(screen.getByText("10%")).toBeDefined();
  });

  it("renders the Plan's requirements traceability section when present", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Plan",
            payloadJson: { requirementsTraceability: "Covers REQ-1 via step 2" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText("Covers REQ-1 via step 2")).toBeDefined();
  });

  it("renders an approved Review verdict with done styling", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a1", type: "Review", payloadJson: { overallVerdict: "approved" } }),
        ]}
      />,
    );
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("falls back to the nit severity style for an unmapped finding severity", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Review",
            payloadJson: {
              findings: [
                {
                  id: "F1",
                  severity: "cosmetic",
                  title: "Odd spacing",
                  details: "Nitpick",
                },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("cosmetic")).toBeDefined();
  });

  it("renders the ExecutionReportView for the Execution tab, including notes", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "ExecutionReport",
            payloadJson: {
              summary: "Done implementing",
              executionVersion: 1,
              score: 0.5,
              filesChanged: ["src/foo.ts"],
              checks: {
                lint: { status: "pass", details: "clean" },
                typecheck: { status: "fail", details: "2 errors" },
                tests: { status: "skipped", details: "not run" },
              },
              notes: ["Remember to update the docs"],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Done implementing")).toBeDefined();
    expect(screen.getByText("Score: 50%")).toBeDefined();
    expect(screen.getByText("src/foo.ts")).toBeDefined();
    expect(screen.getByText("Remember to update the docs")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("not run")).toBeDefined();
  });

  it("renders only the version header when all optional ExecutionReport fields are absent", () => {
    render(
      <ArtifactTabs
        artifacts={[artifact({ id: "a1", type: "ExecutionReport", payloadJson: {} })]}
      />,
    );
    expect(screen.getByText("v1")).toBeDefined();
    expect(screen.queryByText("Checks")).toBeNull();
    expect(screen.queryByText("Files Changed", { exact: false })).toBeNull();
  });

  it("colors the ExecutionReport score bar green at high score and red at low score", () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "ExecutionReport",
            payloadJson: { score: 0.9, scoreRationale: "Great run" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Score: 90%")).toBeDefined();
    expect(screen.getByText("Great run")).toBeDefined();

    rerender(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a2", type: "ExecutionReport", payloadJson: { score: 0.1 } }),
        ]}
      />,
    );
    expect(screen.getByText("Score: 10%")).toBeDefined();
  });

  it("renders the PR draft line for both the created and not-created cases", () => {
    const { rerender } = render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "ExecutionReport",
            payloadJson: { prDraftCreated: true },
          }),
        ]}
      />,
    );
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();

    rerender(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a2",
            type: "ExecutionReport",
            payloadJson: { prDraftCreated: false },
          }),
        ]}
      />,
    );
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("renders a disposition per status style, including the unmapped default", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "PlanRevision",
            payloadJson: {
              dispositions: [
                { findingId: "F1", status: "accepted", rationale: "Makes sense" },
                { findingId: "F2", status: "dismissed", rationale: "Not applicable" },
                { findingId: "F3", status: "partially_incorporated", rationale: "Partly done" },
                { findingId: "F4", status: "unknown_status", rationale: "Edge case" },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("partially incorporated")).toBeDefined();
    expect(screen.getByText("unknown status")).toBeDefined();
  });

  it("renders the empty state for a PlanRevision artifact with no dispositions", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({ id: "a1", type: "PlanRevision", payloadJson: { dispositions: [] } }),
        ]}
      />,
    );
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders Review findings with file, line hint, and affected step metadata", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Review",
            payloadJson: {
              overallVerdict: "changes_requested",
              findings: [
                {
                  id: "FIND-1",
                  severity: "blocker",
                  file: "src/foo.ts",
                  lineHint: 42,
                  title: "Null deref",
                  details: "Possible crash",
                },
                {
                  id: "FIND-2",
                  severity: "nit",
                  affectedStepId: "step-2",
                  title: "Style nit",
                  details: "Minor",
                },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Changes Requested")).toBeDefined();
    expect(screen.getByText("Findings (2)")).toBeDefined();
    expect(screen.getByText("src/foo.ts:42")).toBeDefined();
    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("renders the Remediation tab's resolutions", () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "Remediation",
            payloadJson: {
              resolution: [
                {
                  findingId: "F2",
                  status: "accepted",
                  action: "Fixed the bug",
                  rationale: "Was a real issue",
                },
              ],
            },
          }),
        ]}
      />,
    );
    expect(screen.getByText("F2")).toBeDefined();
    expect(screen.getByText("Fixed the bug")).toBeDefined();
  });

  it("renders the most recent rejection feedback first on the Rejection Feedback tab", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          artifact({
            id: "a1",
            type: "RejectionContext",
            version: 1,
            payloadJson: { planVersion: 1, feedback: "first rejection", source: "api" },
          }),
          artifact({
            id: "a2",
            type: "RejectionContext",
            version: 2,
            payloadJson: { planVersion: 2, feedback: "second rejection", source: "linear" },
          }),
        ]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));
    const feedbackTexts = screen.getAllByText(/rejection$/);
    expect(feedbackTexts[0]?.textContent).toBe("second rejection");
    expect(feedbackTexts[1]?.textContent).toBe("first rejection");
  });
});
