import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing extra for a fully empty review", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText(/Verdict:/i)).toBeNull();
    expect(screen.queryByText(/Findings/)).toBeNull();
  });

  it('shows "Approved" badge in the done style when verdict is "approved"', () => {
    const { container } = render(
      <ReviewView review={{ overallVerdict: "approved" }} />,
    );
    expect(screen.getByText("Verdict:")).toBeDefined();
    const badge = screen.getByText("Approved");
    expect(badge).toBeDefined();
    expect(badge.className).toContain("bg-state-done-bg");
    expect(container.querySelector(".bg-state-blocked-bg")).toBeNull();
  });

  it('shows "Changes Requested" badge in the blocked style for any non-approved verdict', () => {
    const { container } = render(
      <ReviewView review={{ overallVerdict: "changesRequested" }} />,
    );
    const badge = screen.getByText("Changes Requested");
    expect(badge).toBeDefined();
    expect(badge.className).toContain("bg-state-blocked-bg");
    expect(container.querySelector(".bg-state-done-bg")).toBeNull();
  });

  it("does not render a verdict row when overallVerdict is missing", () => {
    render(<ReviewView review={{ summary: "Looks fine" }} />);
    expect(screen.queryByText(/Verdict:/i)).toBeNull();
  });

  it("renders the summary text when present", () => {
    render(<ReviewView review={{ summary: "Overall looks solid." }} />);
    expect(screen.getByText("Overall looks solid.")).toBeDefined();
  });

  it("does not render a summary paragraph when summary is missing", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.querySelector("p.text-text-secondary")).toBeNull();
  });

  it("renders no Findings section when findings array is empty", () => {
    render(<ReviewView review={{ findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
  });

  it("renders a findings count and each finding's severity, title and details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "Missing null check",
              details: "This will throw on null input.",
            },
            {
              id: "f2",
              severity: "nit",
              title: "Naming nit",
              details: "Prefer camelCase.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (2)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("nit")).toBeDefined();
    expect(screen.getByText("Missing null check")).toBeDefined();
    expect(screen.getByText("This will throw on null input.")).toBeDefined();
    expect(screen.getByText("Naming nit")).toBeDefined();
  });

  it("applies the matching severity style class for a known severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "important",
              title: "Perf issue",
              details: "N+1 query",
            },
          ],
        }}
      />,
    );
    const severityBadge = screen.getByText("important");
    expect(severityBadge.className).toContain("severity-important");
  });

  it("falls back to the nit style for an unknown severity value", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "mystery",
              title: "Unknown severity",
              details: "Details here",
            },
          ],
        }}
      />,
    );
    const severityBadge = screen.getByText("mystery");
    expect(severityBadge.className).toContain("severity-nit");
  });

  it("renders file and lineHint when file is present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "suggestion",
              title: "Refactor",
              details: "Extract function",
              file: "src/foo.ts",
              lineHint: 42,
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("src/foo.ts:42")).toBeDefined();
  });

  it("renders file without a line suffix when lineHint is missing", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "suggestion",
              title: "Refactor",
              details: "Extract function",
              file: "src/foo.ts",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("src/foo.ts")).toBeDefined();
  });

  it("renders the affected step id when present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "suggestion",
              title: "Refactor",
              details: "Extract function",
              affectedStepId: "step-3",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-3")).toBeDefined();
  });

  it("does not render the file/step metadata row when neither file nor affectedStepId is present", () => {
    const { container } = render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "suggestion",
              title: "Refactor",
              details: "Extract function",
            },
          ],
        }}
      />,
    );
    expect(container.querySelector(".font-mono.text-text-muted")).toBeNull();
  });
});
