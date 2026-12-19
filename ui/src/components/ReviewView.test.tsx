import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing section-wise for an empty review object", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText("Verdict:")).toBeNull();
    expect(screen.queryByText(/^Findings/)).toBeNull();
  });

  it("renders the Approved verdict with done styling", () => {
    render(<ReviewView review={{ overallVerdict: "approved" }} />);
    expect(screen.getByText("Verdict:")).toBeDefined();
    const badge = screen.getByText("Approved");
    expect(badge.className).toContain("bg-state-done-bg");
  });

  it("renders the Changes Requested verdict with blocked styling for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    const badge = screen.getByText("Changes Requested");
    expect(badge.className).toContain("bg-state-blocked-bg");
  });

  it("renders the summary text when present", () => {
    render(<ReviewView review={{ summary: "Overall looks good." }} />);
    expect(screen.getByText("Overall looks good.")).toBeDefined();
  });

  it("does not render summary paragraph when absent", () => {
    const { container } = render(<ReviewView review={{}} />);
    expect(container.querySelector("p")).toBeNull();
  });

  it("renders findings with count, severity badge, title and details", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "blocker",
              title: "Null pointer risk",
              details: "This could crash.",
            },
            {
              id: "f2",
              severity: "nit",
              title: "Naming nit",
              details: "Consider renaming.",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Findings (2)")).toBeDefined();
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Null pointer risk")).toBeDefined();
    expect(screen.getByText("This could crash.")).toBeDefined();
    expect(screen.getByText("nit")).toBeDefined();
  });

  it("falls back to the nit severity style for an unknown severity value", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "totally-unknown",
              title: "Weird finding",
              details: "Details",
            },
          ],
        }}
      />,
    );
    const badge = screen.getByText("totally-unknown");
    expect(badge.className).toContain("severity-nit");
  });

  it("renders file and lineHint when file is present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "important",
              title: "Issue",
              details: "Details",
              file: "src/index.ts",
              lineHint: 42,
            },
          ],
        }}
      />,
    );
    const metaRow = screen.getByText("Issue").closest("div")?.nextElementSibling;
    expect(metaRow?.textContent).toBe("src/index.ts:42");
  });

  it("renders affectedStepId when present without a file", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "suggestion",
              title: "Issue",
              details: "Details",
              affectedStepId: "step-3",
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-3")).toBeDefined();
  });

  it("does not render the file/step meta row when neither file nor affectedStepId is present", () => {
    render(
      <ReviewView
        review={{
          findings: [
            {
              id: "f1",
              severity: "nit",
              title: "Issue",
              details: "Details",
            },
          ],
        }}
      />,
    );
    expect(screen.queryByText(/Step:/)).toBeNull();
  });

  it("renders a full review with verdict, summary and findings together", () => {
    render(
      <ReviewView
        review={{
          overallVerdict: "approved",
          summary: "LGTM",
          findings: [
            { id: "f1", severity: "nit", title: "Minor", details: "ok" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Approved")).toBeDefined();
    expect(screen.getByText("LGTM")).toBeDefined();
    expect(screen.getByText("Findings (1)")).toBeDefined();
  });
});
