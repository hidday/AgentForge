import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders the version, score, and rationale when present", () => {
    render(
      <ExecutionReportView
        report={{ executionVersion: 2, score: 0.85, scoreRationale: "Solid coverage", summary: "" }}
      />,
    );

    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("Score: 85%")).toBeDefined();
    expect(screen.getByText("Solid coverage")).toBeDefined();
  });

  it("omits the score bar and rationale entirely when score is absent", () => {
    render(<ExecutionReportView report={{ executionVersion: 1 }} />);

    expect(screen.queryByText(/Score:/)).toBeNull();
  });

  it("renders a check per entry with pass/fail/skip styling and details", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "0 problems" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skip", details: "not run" },
          },
        }}
      />,
    );

    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("0 problems")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("not run")).toBeDefined();
  });

  it("does not render a Checks section when checks is absent", () => {
    render(<ExecutionReportView report={{}} />);

    expect(screen.queryByText("Checks")).toBeNull();
  });

  it("lists every changed file and the file count when filesChanged is non-empty", () => {
    render(<ExecutionReportView report={{ filesChanged: ["src/a.ts", "src/b.ts"] }} />);

    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("omits the Files Changed section when filesChanged is empty", () => {
    render(<ExecutionReportView report={{ filesChanged: [] }} />);

    expect(screen.queryByText(/Files Changed/)).toBeNull();
  });

  it("renders each note when notes is non-empty, and omits the section otherwise", () => {
    const { rerender } = render(<ExecutionReportView report={{ notes: ["Watch out for X"] }} />);
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText("Watch out for X")).toBeDefined();

    rerender(<ExecutionReportView report={{ notes: [] }} />);
    expect(screen.queryByText("Notes")).toBeNull();
  });

  it("reports whether a PR draft was created, and omits the line when prDraftCreated is undefined", () => {
    const { rerender } = render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText(/PR Draft:\s*Created/)).toBeDefined();

    rerender(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft:\s*Not created/)).toBeDefined();

    rerender(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft:/)).toBeNull();
  });

  it("renders the summary as markdown when present", () => {
    render(<ExecutionReportView report={{ summary: "Implemented **the thing**" }} />);

    expect(screen.getByText("the thing")).toBeDefined();
  });
});
