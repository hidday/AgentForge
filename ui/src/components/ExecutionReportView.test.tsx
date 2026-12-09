import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders the execution version, defaulting to v1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeTruthy();
  });

  it("renders a custom execution version and score percentage", () => {
    render(<ExecutionReportView report={{ executionVersion: 3, score: 0.65 }} />);
    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText("Score: 65%")).toBeTruthy();
  });

  it("applies the waiting score color in the 0.4-0.7 mid-range", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.55 }} />);
    expect(container.querySelector(".bg-state-waiting")).toBeTruthy();
  });

  it("applies the done score color at or above 0.7", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.85 }} />);
    expect(container.querySelector(".bg-state-done")).toBeTruthy();
  });

  it("renders the score rationale beneath the score bar", () => {
    render(
      <ExecutionReportView
        report={{ score: 0.9, scoreRationale: "All checks passed cleanly." }}
      />,
    );
    expect(screen.getByText("All checks passed cleanly.")).toBeTruthy();
  });

  it("does not render rationale when score is absent", () => {
    render(<ExecutionReportView report={{ scoreRationale: "orphan rationale" }} />);
    expect(screen.queryByText("orphan rationale")).toBeNull();
  });

  it("renders the summary as markdown", () => {
    render(<ExecutionReportView report={{ summary: "Implemented the feature." }} />);
    expect(screen.getByText("Implemented the feature.")).toBeTruthy();
  });

  it("renders pass/fail/other check tiles with status-driven styling", () => {
    const { container } = render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "0 problems" },
            tests: { status: "fail", details: "2 failing" },
            typecheck: { status: "skipped", details: "n/a" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeTruthy();
    expect(screen.getByText("lint")).toBeTruthy();
    expect(screen.getByText("0 problems")).toBeTruthy();
    expect(screen.getByText("2 failing")).toBeTruthy();
    expect(container.querySelector(".border-state-done\\/30")).toBeTruthy();
    expect(container.querySelector(".border-state-blocked\\/30")).toBeTruthy();
  });

  it("renders the files-changed list with a count", () => {
    render(
      <ExecutionReportView
        report={{ filesChanged: ["src/a.ts", "src/b.ts"] }}
      />,
    );
    expect(screen.getByText("Files Changed (2)")).toBeTruthy();
    expect(screen.getByText("src/a.ts")).toBeTruthy();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
  });

  it("renders notes as a bulleted markdown list", () => {
    render(<ExecutionReportView report={{ notes: ["Note one", "Note two"] }} />);
    expect(screen.getByText("Notes")).toBeTruthy();
    expect(screen.getByText("Note one")).toBeTruthy();
    expect(screen.getByText("Note two")).toBeTruthy();
  });

  it("shows PR Draft: Created when prDraftCreated is true", () => {
    render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText("PR Draft: Created")).toBeTruthy();
  });

  it("shows PR Draft: Not created when prDraftCreated is false", () => {
    render(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText("PR Draft: Not created")).toBeTruthy();
  });

  it("omits the PR draft line when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });
});
