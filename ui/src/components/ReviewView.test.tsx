import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders 'Approved' badge with done styling when verdict is approved", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);

    const badge = screen.getByText("Approved");
    expect(badge.className).toContain("bg-state-done-bg");
  });

  it("renders 'Changes Requested' badge with blocked styling for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);

    const badge = screen.getByText("Changes Requested");
    expect(badge.className).toContain("bg-state-blocked-bg");
  });

  it("does not render a verdict badge when overallVerdict is absent", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText("Verdict:")).toBeNull();
  });

  it("renders the summary text when present", () => {
    render(<ReviewView review={{ summary: "Looks solid overall." }} />);
    expect(screen.getByText("Looks solid overall.")).toBeDefined();
  });

  it("does not render a findings section when there are no findings", () => {
    render(<ReviewView review={{ findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
  });

  it("renders findings with severity, title, details, and file/line info", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "Missing null check",
              details: "This will throw on empty input.",
              file: "src/foo.ts",
              lineHint: 42,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Findings (1)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Missing null check")).toBeDefined();
    expect(screen.getByText("This will throw on empty input.")).toBeDefined();
    expect(screen.getByText("src/foo.ts:42")).toBeDefined();
  });

  it("renders the affected step id when file is absent", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f2",
              severity: "suggestion",
              title: "Consider renaming",
              details: "Name is unclear.",
              affectedStepId: "step-3",
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Step: step-3")).toBeDefined();
  });

  it("falls back to the nit severity style for an unrecognized severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f3",
              severity: "weird-severity",
              title: "Edge case",
              details: "Unusual.",
            },
          ],
        }}
      />,
    );

    const badge = screen.getByText("weird-severity");
    expect(badge.className).toContain("bg-severity-nit/10");
  });

  it("does not render the file/step line when neither file nor affectedStepId is present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f4",
              severity: "important",
              title: "No location",
              details: "Just a note.",
            },
          ],
        }}
      />,
    );

    expect(screen.queryByText(/Step:/)).toBeNull();
  });
});
