import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders the default version (v1) when executionVersion is absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("renders a custom execution version", () => {
    render(<ExecutionReportView report={{ executionVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("does not render a score bar when score is absent", () => {
    const { container } = render(<ExecutionReportView report={{}} />);
    expect(container.querySelector(".tabular-nums")).toBeNull();
  });

  it("renders the score percentage and rationale when score is present", () => {
    render(<ExecutionReportView report={{ score: 0.8, scoreRationale: "Solid coverage" }} />);
    expect(screen.getByText("Score: 80%")).toBeDefined();
    expect(screen.getByText("Solid coverage")).toBeDefined();
  });

  it("colors the score bar red below 0.4", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.1 }} />);
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("colors the score bar amber between 0.4 and 0.7", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();
  });

  it("colors the score bar green at or above 0.7", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });

  it("does not render the rationale line when score is present but rationale is absent", () => {
    render(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(screen.queryByText("Solid coverage")).toBeNull();
  });

  it("renders the summary as markdown", () => {
    render(<ExecutionReportView report={{ summary: "Implemented the feature" }} />);
    expect(screen.getByText("Implemented the feature")).toBeDefined();
  });

  it("renders a grid of checks with pass/fail/other icon styling", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "clean" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skipped", details: "no tests run" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("clean")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("no tests run")).toBeDefined();
  });

  it("renders the files-changed list with a count", () => {
    render(<ExecutionReportView report={{ filesChanged: ["src/a.ts", "src/b.ts"] }} />);
    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("does not render the files-changed section when the list is empty", () => {
    render(<ExecutionReportView report={{ filesChanged: [] }} />);
    expect(screen.queryByText(/Files Changed/)).toBeNull();
  });

  it("renders notes as markdown bullets", () => {
    render(<ExecutionReportView report={{ notes: ["Note one", "Note two"] }} />);
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText("Note one")).toBeDefined();
    expect(screen.getByText("Note two")).toBeDefined();
  });

  it("shows 'Created' when prDraftCreated is true", () => {
    render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();
  });

  it("shows 'Not created' when prDraftCreated is false", () => {
    render(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("does not render the PR draft line when prDraftCreated is absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });
});
