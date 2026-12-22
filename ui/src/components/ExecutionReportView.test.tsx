import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders the execution version, defaulting to 1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("renders an explicit execution version", () => {
    render(<ExecutionReportView report={{ executionVersion: 2 }} />);
    expect(screen.getByText("v2")).toBeDefined();
  });

  it("renders a score percentage and rationale, with the done color for high scores", () => {
    const { container } = render(
      <ExecutionReportView
        report={{ score: 0.9, scoreRationale: "All checks pass cleanly." }}
      />,
    );
    expect(screen.getByText("Score: 90%")).toBeDefined();
    expect(screen.getByText("All checks pass cleanly.")).toBeDefined();
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });

  it("uses the waiting color for a mid-range score and the blocked color for a low score", () => {
    const mid = render(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(mid.container.querySelector(".bg-state-waiting")).not.toBeNull();
    mid.unmount();

    const low = render(<ExecutionReportView report={{ score: 0.1 }} />);
    expect(low.container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("omits the score bar and rationale when score is absent", () => {
    render(<ExecutionReportView report={{ scoreRationale: "unused" }} />);
    expect(screen.queryByText(/Score:/)).toBeNull();
    expect(screen.queryByText("unused")).toBeNull();
  });

  it("renders the markdown summary", () => {
    render(<ExecutionReportView report={{ summary: "Implemented the endpoint." }} />);
    expect(screen.getByText("Implemented the endpoint.")).toBeDefined();
  });

  it("renders checks with pass/fail/other icon states", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "0 problems" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skipped", details: "not run" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("0 problems")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("not run")).toBeDefined();
  });

  it("renders the list of changed files with a count", () => {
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
    render(<ExecutionReportView report={{ notes: ["Note one", "Note two"] }} />);
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText("Note one")).toBeDefined();
    expect(screen.getByText("Note two")).toBeDefined();
  });

  it("reports PR draft created vs not created", () => {
    const created = render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(created.getByText(/PR Draft: Created/)).toBeDefined();
    created.unmount();

    const notCreated = render(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(notCreated.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("omits the PR draft line entirely when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft/)).toBeNull();
  });
});
