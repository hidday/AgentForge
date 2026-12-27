import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders version, score bar, rationale, and summary markdown", () => {
    render(
      <ExecutionReportView
        report={{
          executionVersion: 2,
          score: 0.9,
          scoreRationale: "All checks passed cleanly.",
          summary: "Implemented the feature end to end.",
        }}
      />,
    );

    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("Score: 90%")).toBeDefined();
    expect(screen.getByText(/All checks passed cleanly/)).toBeDefined();
    expect(screen.getByText(/Implemented the feature end to end/)).toBeDefined();
  });

  it("colors the score bar red below 0.4 and amber between 0.4 and 0.7", () => {
    const { container, rerender } = render(
      <ExecutionReportView report={{ score: 0.2 }} />,
    );
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();

    rerender(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();

    rerender(<ExecutionReportView report={{ score: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });

  it("defaults executionVersion to 1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("does not render the score rationale when score is missing", () => {
    render(
      <ExecutionReportView
        report={{ scoreRationale: "Should not show without a score" }}
      />,
    );
    expect(screen.queryByText(/Should not show without a score/)).toBeNull();
  });

  it("renders checks with pass/fail/skip styling", () => {
    const { container } = render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "0 errors" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skipped", details: "not run" },
          },
        }}
      />,
    );

    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("0 errors")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(container.querySelector(".border-state-done\\/30")).not.toBeNull();
    expect(container.querySelector(".border-state-blocked\\/30")).not.toBeNull();
  });

  it("renders the files changed list with count", () => {
    render(
      <ExecutionReportView
        report={{ filesChanged: ["src/a.ts", "src/b.ts"] }}
      />,
    );

    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("renders notes as a bulleted markdown list", () => {
    render(
      <ExecutionReportView report={{ notes: ["First note", "Second note"] }} />,
    );

    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText(/First note/)).toBeDefined();
    expect(screen.getByText(/Second note/)).toBeDefined();
  });

  it("shows PR draft created state when true and not created when false", () => {
    const { rerender } = render(
      <ExecutionReportView report={{ prDraftCreated: true }} />,
    );
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();

    rerender(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("omits the PR draft line entirely when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });

  it("renders nothing extra for an empty report beyond the header", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText("Checks")).toBeNull();
    expect(screen.queryByText(/Files Changed/)).toBeNull();
    expect(screen.queryByText("Notes")).toBeNull();
  });
});
