import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

function makeArtifact(type: string, payloadJson: unknown, version = 1, id = `${type}-${version}`): Artifact {
  return {
    id,
    runId: "run-1",
    type,
    version,
    payloadJson,
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
  };
}

describe("ArtifactTabs", () => {
  it("shows an empty-run message when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(screen.getByText(/hasn't produced any output/)).toBeDefined();
  });

  it("only renders tabs for artifact types that are present, defaulting to the first", () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", { summary: "The plan" }), makeArtifact("Review", { summary: "The review" })]}
      />,
    );
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Code Review" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Execution" })).toBeNull();
    // Plan tab active by default (first available)
    expect(screen.getByText("The plan")).toBeDefined();
  });

  it("switches the rendered content when a different tab is clicked", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", { summary: "The plan" }), makeArtifact("Review", { summary: "The review" })]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByText("The review")).toBeDefined();
    expect(screen.queryByText("The plan")).toBeNull();
  });

  it("renders the PlanRevision view with disposition statuses", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [{ findingId: "F1", status: "accepted", rationale: "fixed" }],
          }),
        ]}
      />,
    );
    expect(screen.getByText("F1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("fixed")).toBeDefined();
  });

  it("shows an empty-dispositions message for a PlanRevision with none", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanRevision", {})]} />);
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("styles dismissed and partially_incorporated disposition statuses distinctly", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "F3", status: "dismissed", rationale: "not applicable" },
              { findingId: "F4", status: "partially_incorporated", rationale: "half done" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("dismissed").className).toContain("state-blocked");
    expect(screen.getByText("partially incorporated").className).toContain("state-waiting");
  });

  it("formats an unrecognized disposition status with the default neutral style", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [{ findingId: "F2", status: "still_pending", rationale: "tbd" }],
          }),
        ]}
      />,
    );
    const badge = screen.getByText("still pending");
    expect(badge.className).toContain("surface-hover");
  });

  it("renders the Remediation view's resolutions and default execution version note", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "F1", status: "accepted", action: "Fixed null check", rationale: "was missing" },
            ],
          }),
        ]}
      />,
    );
    expect(screen.getByText("Fixed null check")).toBeDefined();
    expect(screen.getByText(/v2.*report/)).toBeDefined();
  });

  it("renders the Remediation view's rejected-status styling and custom execution version", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "F1", status: "rejected", action: "No change", rationale: "disagree" },
            ],
            executionReport: { executionVersion: 5 },
          }),
        ]}
      />,
    );
    expect(screen.getByText("rejected").className).toContain("state-blocked");
    expect(screen.getByText(/v5.*report/)).toBeDefined();
  });

  it("collects and sorts RejectionContext artifacts newest-first", () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("RejectionContext", { planVersion: 1, feedback: "first try", source: "linear" }, 1, "r1"),
          makeArtifact("RejectionContext", { planVersion: 2, feedback: "second try", source: "api" }, 2, "r2"),
        ]}
      />,
    );
    const headers = screen.getAllByText(/Rejection$/);
    expect(headers[0].textContent).toBe("Plan V2 Rejection");
    expect(headers[1].textContent).toBe("Plan V1 Rejection");
  });

  it("does not show the rejection-feedback tab when no RejectionContext artifact exists", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", {})]} />);
    expect(screen.queryByRole("button", { name: "Rejection Feedback" })).toBeNull();
  });

  it("renders the PlanReview artifact through the shared ReviewView branch", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanReview", { summary: "plan review summary" })]} />);
    expect(screen.getByText("plan review summary")).toBeDefined();
  });
});
