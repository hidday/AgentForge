import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("shows 'Approved' for an approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("shows 'Changes Requested' for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    expect(screen.getByText("Changes Requested")).toBeDefined();
  });

  it("omits the verdict row when no verdict is present", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText("Verdict:")).toBeNull();
  });

  it("renders the summary text", () => {
    render(<ReviewView review={{ summary: "Looks solid overall." }} />);
    expect(screen.getByText("Looks solid overall.")).toBeDefined();
  });

  it("renders findings with a count heading and severity badge", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "SQL injection risk",
              details: "Unescaped input reaches the query.",
              file: "src/db.ts",
              lineHint: 42,
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Findings (1)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("SQL injection risk")).toBeDefined();
    expect(screen.getByText("Unescaped input reaches the query.")).toBeDefined();
    expect(screen.getByText("src/db.ts:42")).toBeDefined();
  });

  it("renders the affected step id when present instead of a file", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "nit",
              title: "Minor style issue",
              details: "x",
              affectedStepId: "step-2",
            },
          ],
        }}
      />,
    );

    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("falls back to the nit style for an unrecognized severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "unknown-severity", title: "t", details: "d" },
          ],
        }}
      />,
    );

    const badge = screen.getByText("unknown-severity");
    expect(badge.className).toContain("severity-nit");
  });

  it("does not render a file/step line when neither is present", () => {
    render(
      <ReviewView
        review={{
          findings: [{ id: "f1", severity: "suggestion", title: "t", details: "d" }],
        }}
      />,
    );

    expect(screen.queryByText(/^Step:/)).toBeNull();
  });

  it("renders nothing extra for an empty review", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.querySelectorAll("h4")).toHaveLength(0);
  });
});
