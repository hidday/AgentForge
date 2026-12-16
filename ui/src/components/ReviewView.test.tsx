import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing extra for an empty review payload", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.textContent).toBe("");
  });

  it("shows an 'Approved' badge for an approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("shows a 'Changes Requested' badge for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    expect(screen.getByText("Changes Requested")).toBeDefined();
  });

  it("renders the summary text", () => {
    render(<ReviewView review={{ summary: "Looks mostly good." }} />);
    expect(screen.getByText("Looks mostly good.")).toBeDefined();
  });

  it("renders findings with severity, title, and details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "Missing null check",
              details: "This will throw on empty input.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (1)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Missing null check")).toBeDefined();
    expect(screen.getByText("This will throw on empty input.")).toBeDefined();
  });

  it("falls back to the nit severity style for an unrecognised severity", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "weird", title: "T", details: "D" },
          ],
        }}
      />,
    );
    const badge = screen.getByText("weird");
    expect(badge.className).toContain("severity-nit");
  });

  it("shows the file (and line hint) for a finding that has one", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "nit", title: "T", details: "D", file: "src/foo.ts", lineHint: 42 },
          ],
        }}
      />,
    );
    expect(screen.getByText("src/foo.ts:42")).toBeDefined();
  });

  it("shows the file without a line suffix when lineHint is absent", () => {
    render(
      <ReviewView
        review={{
          findings: [{ id: "f1", severity: "nit", title: "T", details: "D", file: "src/foo.ts" }],
        }}
      />,
    );
    expect(screen.getByText("src/foo.ts")).toBeDefined();
  });

  it("shows the affected step id when present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "nit", title: "T", details: "D", affectedStepId: "step-2" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("does not render the file/step metadata row when neither is present", () => {
    render(
      <ReviewView
        review={{ findings: [{ id: "f1", severity: "nit", title: "T", details: "D" }] }}
      />,
    );
    expect(screen.queryByText(/Step:/)).toBeNull();
  });
});
