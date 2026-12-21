import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing meaningful when the payload is empty", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.querySelector(".space-y-4")).not.toBeNull();
    expect(screen.queryByText("Verdict:")).toBeNull();
  });

  it("shows an 'Approved' verdict badge", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("shows a 'Changes Requested' verdict badge for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    expect(screen.getByText("Changes Requested")).toBeDefined();
  });

  it("renders the summary text", () => {
    render(<ReviewView review={{ summary: "Looks solid overall." }} />);
    expect(screen.getByText("Looks solid overall.")).toBeDefined();
  });

  it("renders findings with severity, title, file/line, and details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              file: "src/app.ts",
              lineHint: 42,
              title: "Null pointer risk",
              details: "This can crash.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (1)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Null pointer risk")).toBeDefined();
    expect(screen.getByText("src/app.ts:42")).toBeDefined();
    expect(screen.getByText("This can crash.")).toBeDefined();
  });

  it("renders an affected step id instead of a file when file is absent", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "nit",
              affectedStepId: "step-2",
              title: "Minor nit",
              details: "Consider renaming.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("falls back to the 'nit' style for an unrecognised severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "unknown-severity", title: "Odd", details: "x" },
          ],
        }}
      />,
    );
    expect(screen.getByText("unknown-severity")).toBeDefined();
  });

  it("does not render a findings section when findings is empty", () => {
    render(<ReviewView review={{ findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
  });
});
