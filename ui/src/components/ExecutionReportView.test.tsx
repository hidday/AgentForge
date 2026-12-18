import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("defaults the execution version to 1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("shows an explicit execution version", () => {
    render(<ExecutionReportView report={{ executionVersion: 4 }} />);
    expect(screen.getByText("v4")).toBeDefined();
  });

  it.each([
    [0.9, "bg-state-done"],
    [0.5, "bg-state-waiting"],
    [0.1, "bg-state-blocked"],
  ])("colors the score bar for score=%s", (score, expectedClass) => {
    const { container } = render(<ExecutionReportView report={{ score }} />);
    expect(screen.getByText(`Score: ${Math.round(score * 100)}%`)).toBeDefined();
    expect(container.querySelector(`.${expectedClass}`)).not.toBeNull();
  });

  it("shows the score rationale only alongside a score", () => {
    render(<ExecutionReportView report={{ scoreRationale: "orphaned rationale" }} />);
    expect(screen.queryByText("orphaned rationale")).toBeNull();

    render(<ExecutionReportView report={{ score: 0.8, scoreRationale: "solid tests" }} />);
    expect(screen.getByText("solid tests")).toBeDefined();
  });

  it("renders the summary as markdown", () => {
    render(<ExecutionReportView report={{ summary: "Implemented the feature." }} />);
    expect(screen.getByText("Implemented the feature.")).toBeDefined();
  });

  it("renders a check grid with pass/fail/other styling", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "clean" },
            tests: { status: "fail", details: "2 failing" },
            typecheck: { status: "skipped", details: "n/a" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("clean")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("2 failing")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
  });

  it("renders the changed files list with a count", () => {
    render(<ExecutionReportView report={{ filesChanged: ["a.ts", "b.ts"] }} />);
    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("a.ts")).toBeDefined();
    expect(screen.getByText("b.ts")).toBeDefined();
  });

  it("renders notes as a bulleted markdown list", () => {
    render(<ExecutionReportView report={{ notes: ["Consider follow-up cleanup"] }} />);
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText("Consider follow-up cleanup")).toBeDefined();
  });

  it("shows 'Created' when a PR draft was created and 'Not created' when it wasn't", () => {
    const { rerender } = render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();

    rerender(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("omits the PR draft line entirely when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });
});
