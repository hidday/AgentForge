import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders version, confidence bar, summary, and requirements traceability", () => {
    render(
      <PlanView
        plan={{
          planVersion: 3,
          confidence: 0.85,
          summary: "This plan adds a new endpoint.",
          requirementsTraceability: "Covers issue AC-1 and AC-2.",
        }}
      />,
    );

    expect(screen.getByText("v3")).toBeDefined();
    expect(screen.getByText("85%")).toBeDefined();
    expect(screen.getByText(/This plan adds a new endpoint/)).toBeDefined();
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText(/Covers issue AC-1 and AC-2/)).toBeDefined();
  });

  it("renders steps in order with 1-based index labels", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Add migration", description: "Create the table." },
            { id: "s2", title: "Add route", description: "Wire up the handler." },
          ],
        }}
      />,
    );

    expect(screen.getByText("Steps")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
    expect(screen.getByText("Add migration")).toBeDefined();
    expect(screen.getByText("Add route")).toBeDefined();
  });

  it("renders assumptions and risks lists", () => {
    render(
      <PlanView
        plan={{
          assumptions: ["The DB is already migrated."],
          risks: ["This could break existing clients."],
        }}
      />,
    );

    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText(/The DB is already migrated/)).toBeDefined();
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText(/This could break existing clients/)).toBeDefined();
  });

  it("renders open questions, marking the ones required for execution", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Should we paginate?", requiredForExecution: true },
            { id: "q2", question: "What about sorting?", requiredForExecution: false },
          ],
        }}
      />,
    );

    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText(/Should we paginate/)).toBeDefined();
    expect(screen.getByText(/What about sorting/)).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();
  });

  it("colors the confidence bar red below 0.4 and amber between 0.4 and 0.7", () => {
    const { container, rerender } = render(
      <PlanView plan={{ confidence: 0.2 }} />,
    );
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();

    rerender(<PlanView plan={{ confidence: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();

    rerender(<PlanView plan={{ confidence: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });

  it("renders only the minimal header with no optional fields present", () => {
    const { container } = render(<PlanView plan={{}} />);

    expect(screen.queryByText("Steps")).toBeNull();
    expect(screen.queryByText("Assumptions")).toBeNull();
    expect(screen.queryByText("Risks")).toBeNull();
    expect(screen.queryByText("Open Questions")).toBeNull();
    expect(screen.queryByText("Requirements Traceability")).toBeNull();
    // Header row renders with no version/confidence text.
    expect(container.querySelector(".space-y-5")).not.toBeNull();
  });
});
