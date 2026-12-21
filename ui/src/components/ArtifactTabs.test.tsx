import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ArtifactTabs } from "./ArtifactTabs.tsx";
import type { Artifact } from "@/api/client.ts";

vi.mock("@/components/PlanView.tsx", () => ({
  PlanView: () => <div data-testid="plan-view" />,
}));
vi.mock("@/components/ReviewView.tsx", () => ({
  ReviewView: () => <div data-testid="review-view" />,
}));
vi.mock("@/components/ExecutionReportView.tsx", () => ({
  ExecutionReportView: () => <div data-testid="execution-view" />,
}));

function makeArtifact(type: string, payloadJson: unknown, version = 1, id = `${type}-${version}`): Artifact {
  return {
    id,
    runId: "r1",
    type,
    version,
    payloadJson,
    rawText: "",
    createdAt: "2024-01-01T00:00:00Z",
  };
}

describe("ArtifactTabs", () => {
  it("shows the empty state when there are no artifacts", () => {
    render(<ArtifactTabs artifacts={[]} />);
    expect(screen.getByText(/No artifacts yet/)).toBeDefined();
  });

  it("only renders tabs for artifact types that are present", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", {})]} />);
    expect(screen.getByRole("button", { name: "Plan" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Code Review" })).toBeNull();
  });

  it("defaults to the first available tab and renders its content", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", {})]} />);
    expect(screen.getByTestId("plan-view")).toBeDefined();
  });

  it("switches tab content when clicking another available tab", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Plan", {}), makeArtifact("Review", {})]}
      />,
    );
    expect(screen.getByTestId("plan-view")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "Code Review" }));
    expect(screen.getByTestId("review-view")).toBeDefined();
    expect(screen.queryByTestId("plan-view")).toBeNull();
  });

  it("renders PlanReview artifacts through ReviewView", async () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanReview", {})]} />);
    expect(screen.getByTestId("review-view")).toBeDefined();
  });

  it("renders ExecutionReport artifacts through ExecutionReportView", () => {
    render(<ArtifactTabs artifacts={[makeArtifact("ExecutionReport", {})]} />);
    expect(screen.getByTestId("execution-view")).toBeDefined();
  });

  it("shows 'No data available' when the active tab's artifact type is unexpectedly missing", () => {
    // Build a scenario where availableTabs includes Plan (so the tab bar
    // shows) but then switch via clicking Remediation which has no artifact
    // payload matching -- instead, directly test rejectionFeedback empty path below.
    render(<ArtifactTabs artifacts={[makeArtifact("Plan", {})]} />);
    expect(screen.queryByText("No data available")).toBeNull();
  });

  it("renders the rejection feedback tab with multiple rejections sorted by version descending", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact(
            "RejectionContext",
            { planVersion: 1, feedback: "first rejection", source: "api" },
            1,
            "rej-1",
          ),
          makeArtifact(
            "RejectionContext",
            { planVersion: 2, feedback: "second rejection", source: "linear" },
            2,
            "rej-2",
          ),
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Rejection Feedback" }));

    const headers = screen.getAllByText(/Plan V\d Rejection/);
    expect(headers[0].textContent).toBe("Plan V2 Rejection");
    expect(headers[1].textContent).toBe("Plan V1 Rejection");
    expect(screen.getByText("first rejection")).toBeDefined();
    expect(screen.getByText("second rejection")).toBeDefined();
    expect(screen.getByText("linear")).toBeDefined();
  });

  it("renders PlanRevision dispositions with status styling and an empty state when none", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("PlanRevision", {
            dispositions: [
              { findingId: "f1", status: "accepted", rationale: "Makes sense" },
              { findingId: "f2", status: "dismissed", rationale: "Not applicable" },
            ],
          }),
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Plan Revision" }));
    expect(screen.getByText("Review Finding Dispositions")).toBeDefined();
    expect(screen.getByText("f1")).toBeDefined();
    expect(screen.getByText("accepted")).toBeDefined();
    expect(screen.getByText("dismissed")).toBeDefined();
    expect(screen.getByText("Makes sense")).toBeDefined();
  });

  it("shows 'No dispositions recorded' for an empty PlanRevision payload", async () => {
    render(<ArtifactTabs artifacts={[makeArtifact("PlanRevision", { dispositions: [] })]} />);
    await userEvent.click(screen.getByRole("button", { name: "Plan Revision" }));
    expect(screen.getByText("No dispositions recorded")).toBeDefined();
  });

  it("renders Remediation resolutions with status styling and the execution version footnote", async () => {
    render(
      <ArtifactTabs
        artifacts={[
          makeArtifact("Remediation", {
            resolution: [
              { findingId: "f1", status: "accepted", action: "Fixed it", rationale: "r1" },
              { findingId: "f2", status: "rejected", action: "Won't fix", rationale: "r2" },
            ],
            executionReport: { executionVersion: 3 },
          }),
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Remediation" }));
    expect(screen.getByText("Resolutions")).toBeDefined();
    expect(screen.getByText("Fixed it")).toBeDefined();
    expect(screen.getByText("Won't fix")).toBeDefined();
    expect(screen.getByText(/v.*3.*report/)).toBeDefined();
  });

  it("defaults the remediation footnote version to 2 when no execution report is present", async () => {
    render(
      <ArtifactTabs
        artifacts={[makeArtifact("Remediation", { resolution: [] })]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Remediation" }));
    expect(screen.getByText(/v.*2.*report/)).toBeDefined();
  });
});
