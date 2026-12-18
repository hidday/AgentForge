import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing meaningful for an empty review object", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.textContent).toBe("");
  });

  it("shows 'Approved' styling for an approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("shows 'Changes Requested' for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    expect(screen.getByText("Changes Requested")).toBeDefined();
  });

  it("renders the summary text when present", () => {
    render(<ReviewView review={{ summary: "Looks solid overall." }} />);
    expect(screen.getByText("Looks solid overall.")).toBeDefined();
  });

  it("renders the findings count and each finding's severity, title, and details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "blocker", title: "Null deref", details: "Will crash" },
            { id: "f2", severity: "nit", title: "Naming", details: "Rename var" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (2)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Null deref")).toBeDefined();
    expect(screen.getByText("Will crash")).toBeDefined();
  });

  it("falls back to the 'nit' severity style for an unrecognized severity", () => {
    render(
      <ReviewView
        review={{
          findings: [{ id: "f1", severity: "mystery", title: "T", details: "D" }],
        }}
      />,
    );
    const badge = screen.getByText("mystery");
    expect(badge.className).toContain("severity-nit");
  });

  it("shows the file and line hint when present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "important", title: "T", details: "D", file: "a.ts", lineHint: 10 },
          ],
        }}
      />,
    );
    expect(screen.getByText("a.ts:10")).toBeDefined();
  });

  it("shows the file without a line suffix when lineHint is absent", () => {
    render(
      <ReviewView
        review={{
          findings: [{ id: "f1", severity: "important", title: "T", details: "D", file: "a.ts" }],
        }}
      />,
    );
    expect(screen.getByText("a.ts")).toBeDefined();
  });

  it("shows the affected step id when present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "important", title: "T", details: "D", affectedStepId: "step-2" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("does not render the file/step metadata row when neither is present", () => {
    render(
      <ReviewView
        review={{ findings: [{ id: "f1", severity: "important", title: "T", details: "D" }] }}
      />,
    );
    expect(screen.queryByText(/Step:/)).toBeNull();
  });

  it("does not render a findings section when findings is empty", () => {
    render(<ReviewView review={{ findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
  });
});
