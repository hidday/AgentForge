import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders an Approved badge for an approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "approved", summary: "Looks good" }} />);
    expect(screen.getByText("Approved")).toBeTruthy();
    expect(screen.getByText("Looks good")).toBeTruthy();
  });

  it("renders a Changes Requested badge for a non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    expect(screen.getByText("Changes Requested")).toBeTruthy();
  });

  it("omits the verdict row entirely when verdict is absent", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText("Verdict:")).toBeNull();
  });

  it("renders findings count, severity, file/line and step details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "Null pointer risk",
              details: "This will crash on empty input.",
              file: "src/foo.ts",
              lineHint: 42,
            },
            {
              id: "f2",
              severity: "nit",
              title: "Style nit",
              details: "Prefer const.",
              affectedStepId: "step-1",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (2)")).toBeTruthy();
    expect(screen.getByText("Null pointer risk")).toBeTruthy();
    expect(screen.getByText("src/foo.ts:42")).toBeTruthy();
    expect(screen.getByText("Step: step-1")).toBeTruthy();
    expect(screen.getByText("blocker")).toBeTruthy();
  });

  it("falls back to the nit style for an unknown severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "unknown-severity", title: "T", details: "D" },
          ],
        }}
      />,
    );
    const badge = screen.getByText("unknown-severity");
    expect(badge.className).toContain("severity-nit");
  });

  it("renders no findings section when findings is empty", () => {
    render(<ReviewView review={{ findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
  });
});
