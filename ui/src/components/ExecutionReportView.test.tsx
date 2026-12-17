import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

const FULL_REPORT = {
  executionVersion: 2,
  score: 0.9,
  scoreRationale: "Clean implementation with full test coverage.",
  summary: "Implemented the **feature** end to end.",
  checks: {
    lint: { status: "pass", details: "No issues" },
    tests: { status: "fail", details: "2 failing" },
    typecheck: { status: "skipped", details: "n/a" },
  },
  filesChanged: ["src/a.ts", "src/b.ts"],
  notes: ["Note one", "Note two"],
  prDraftCreated: true,
};

describe("ExecutionReportView – full content rendering", () => {
  it("renders the execution version", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("v2")).toBeDefined();
  });

  it("renders the score percentage and rationale", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("Score: 90%")).toBeDefined();
    expect(screen.getByText(/Clean implementation/)).toBeDefined();
  });

  it("renders the summary through Markdown", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("feature", { exact: false })).toBeDefined();
  });

  it("renders each check with its status-derived styling", () => {
    const { container } = render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("No issues")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("2 failing")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();

    const passCard = screen.getByText("lint").closest("div.rounded");
    expect(passCard?.className).toContain("border-state-done");
    const failCard = screen.getByText("tests").closest("div.rounded");
    expect(failCard?.className).toContain("border-state-blocked");
    const otherCard = screen.getByText("typecheck").closest("div.rounded");
    expect(otherCard?.className).not.toContain("border-state-done");
    expect(otherCard?.className).not.toContain("border-state-blocked");
    expect(container.textContent).toContain("Checks");
  });

  it("renders the list of changed files", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("renders notes", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText("Note one")).toBeDefined();
    expect(screen.getByText("Note two")).toBeDefined();
  });

  it("renders PR draft status when prDraftCreated is true", () => {
    render(<ExecutionReportView report={FULL_REPORT} />);
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();
  });

  it("renders 'Not created' when prDraftCreated is false", () => {
    render(<ExecutionReportView report={{ ...FULL_REPORT, prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });
});

describe("ExecutionReportView – score bar color thresholds", () => {
  function barClassFor(score: number) {
    const { container } = render(
      <ExecutionReportView report={{ ...FULL_REPORT, score }} />,
    );
    return container.querySelector(".h-full.rounded-full")!.className;
  }

  it("uses the 'done' color at score >= 0.7", () => {
    expect(barClassFor(0.7)).toContain("bg-state-done");
  });

  it("uses the 'waiting' color for 0.4 <= score < 0.7", () => {
    expect(barClassFor(0.4)).toContain("bg-state-waiting");
    expect(barClassFor(0.69)).toContain("bg-state-waiting");
  });

  it("uses the 'blocked' color for score < 0.4", () => {
    expect(barClassFor(0.39)).toContain("bg-state-blocked");
    expect(barClassFor(0)).toContain("bg-state-blocked");
  });
});

describe("ExecutionReportView – empty/missing data", () => {
  it("defaults executionVersion to 1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("omits the score bar/rationale when score is absent", () => {
    const { container } = render(<ExecutionReportView report={{}} />);
    expect(container.querySelector(".h-full.rounded-full")).toBeNull();
    expect(screen.queryByText(/Score:/)).toBeNull();
  });

  it("omits checks, files changed, notes and PR draft sections when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText("Checks")).toBeNull();
    expect(screen.queryByText(/Files Changed/)).toBeNull();
    expect(screen.queryByText("Notes")).toBeNull();
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });
});
