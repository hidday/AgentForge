import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

describe("ReviewView", () => {
  it("renders nothing for verdict/summary/findings when payload has none of them", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText("Verdict:")).toBeNull();
    expect(screen.queryByText(/Findings/)).toBeNull();
  });

  it("shows 'Approved' styling and label when overallVerdict is approved", () => {
    render(<ReviewView review={{ overallVerdict: "approved", summary: "Looks good" }} />);
    expect(screen.getByText("Verdict:")).toBeTruthy();
    const badge = screen.getByText("Approved");
    expect(badge.className).toContain("bg-state-done-bg");
    expect(screen.getByText("Looks good")).toBeTruthy();
  });

  it("shows 'Changes Requested' for any non-approved verdict", () => {
    render(<ReviewView review={{ overallVerdict: "changes_requested" }} />);
    const badge = screen.getByText("Changes Requested");
    expect(badge.className).toContain("bg-state-blocked-bg");
  });

  it("renders the findings count heading and one card per finding", () => {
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
    expect(screen.getByText("Findings (2)")).toBeTruthy();
    expect(screen.getByText("Null deref")).toBeTruthy();
    expect(screen.getByText("Will crash")).toBeTruthy();
    expect(screen.getByText("Naming")).toBeTruthy();
  });

  it("falls back to the nit severity style for an unrecognized severity value", () => {
    render(
      <ReviewView
        review={{
          findings: [{ id: "f1", severity: "totally-unknown", title: "Weird", details: "x" }],
        }}
      />,
    );
    const severityBadge = screen.getByText("totally-unknown");
    expect(severityBadge.className).toContain("bg-severity-nit/10");
  });

  it("renders file and line hint together, and omits the colon when lineHint is absent", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "important", title: "A", details: "d", file: "src/a.ts", lineHint: 42 },
            { id: "f2", severity: "important", title: "B", details: "d", file: "src/b.ts" },
          ],
        }}
      />,
    );
    expect(screen.getByText("src/a.ts:42")).toBeTruthy();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
  });

  it("renders the affected step id when present instead of / alongside file info", () => {
    render(
      <ReviewView
        review={{
          findings: [
            { id: "f1", severity: "important", title: "A", details: "d", affectedStepId: "step-3" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step: step-3")).toBeTruthy();
  });

  it("does not render the file/step metadata row when neither file nor affectedStepId is present", () => {
    const { container } = render(
      <ReviewView
        review={{ findings: [{ id: "f1", severity: "important", title: "A", details: "d" }] }}
      />,
    );
    expect(container.querySelector(".font-mono.text-text-muted")).toBeNull();
  });
});
