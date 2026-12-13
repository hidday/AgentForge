import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders nothing extra for a fully empty plan (no optional sections)", () => {
    const { container } = render(<PlanView plan={{}} />);
    // No version, confidence, summary, traceability, steps, assumptions, risks, questions
    expect(screen.queryByText(/^v\d/)).toBeNull();
    expect(container.querySelector(".bg-border")).toBeNull();
    expect(screen.queryByText("Steps")).toBeNull();
    expect(screen.queryByText("Assumptions")).toBeNull();
    expect(screen.queryByText("Risks")).toBeNull();
    expect(screen.queryByText("Open Questions")).toBeNull();
    expect(screen.queryByText("Requirements Traceability")).toBeNull();
  });

  it("shows the plan version when present", () => {
    render(<PlanView plan={{ planVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("does not show a version badge when planVersion is missing", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText(/^v\d/)).toBeNull();
  });

  it("renders a high-confidence bar (>=0.7) in the done color with correct width and percentage", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.85 }} />);
    expect(screen.getByText("85%")).toBeDefined();
    const fill = container.querySelector(".bg-state-done");
    expect(fill).not.toBeNull();
    expect((fill as HTMLElement).style.width).toBe("85%");
  });

  it("renders a mid-confidence bar (>=0.4 and <0.7) in the waiting color", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.5 }} />);
    expect(screen.getByText("50%")).toBeDefined();
    const fill = container.querySelector(".bg-state-waiting");
    expect(fill).not.toBeNull();
  });

  it("renders a low-confidence bar (<0.4) in the blocked color", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.2 }} />);
    expect(screen.getByText("20%")).toBeDefined();
    const fill = container.querySelector(".bg-state-blocked");
    expect(fill).not.toBeNull();
  });

  it("does not render the confidence bar when confidence is missing", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelector(".tabular-nums")).toBeNull();
  });

  it("renders the summary via Markdown when present", () => {
    render(<PlanView plan={{ summary: "This is the plan summary." }} />);
    expect(screen.getByText("This is the plan summary.")).toBeDefined();
  });

  it("does not render a summary block when summary is missing", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelector(".leading-relaxed")).toBeNull();
  });

  it("renders Requirements Traceability section when present", () => {
    render(
      <PlanView
        plan={{ requirementsTraceability: "Covers REQ-1 and REQ-2." }}
      />,
    );
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText("Covers REQ-1 and REQ-2.")).toBeDefined();
  });

  it("does not render Requirements Traceability when missing", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText("Requirements Traceability")).toBeNull();
  });

  it("renders no Steps section when steps array is empty", () => {
    render(<PlanView plan={{ steps: [] }} />);
    expect(screen.queryByText("Steps")).toBeNull();
  });

  it("renders populated steps with numbering, titles and descriptions", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Set up project", description: "Init repo" },
            { id: "s2", title: "Write code", description: "Implement feature" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Steps")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
    expect(screen.getByText("Set up project")).toBeDefined();
    expect(screen.getByText("Init repo")).toBeDefined();
    expect(screen.getByText("Write code")).toBeDefined();
    expect(screen.getByText("Implement feature")).toBeDefined();
  });

  it("renders no Assumptions section when assumptions array is empty", () => {
    render(<PlanView plan={{ assumptions: [] }} />);
    expect(screen.queryByText("Assumptions")).toBeNull();
  });

  it("renders populated assumptions list", () => {
    render(
      <PlanView plan={{ assumptions: ["Node 22 is available", "DB is seeded"] }} />,
    );
    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText("Node 22 is available")).toBeDefined();
    expect(screen.getByText("DB is seeded")).toBeDefined();
  });

  it("renders no Risks section when risks array is empty", () => {
    render(<PlanView plan={{ risks: [] }} />);
    expect(screen.queryByText("Risks")).toBeNull();
  });

  it("renders populated risks list", () => {
    render(<PlanView plan={{ risks: ["Migration may fail"] }} />);
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText("Migration may fail")).toBeDefined();
  });

  it("renders no Open Questions section when openQuestions array is empty", () => {
    render(<PlanView plan={{ openQuestions: [] }} />);
    expect(screen.queryByText("Open Questions")).toBeNull();
  });

  it("renders open questions, showing 'blocks execution' only for required ones", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            {
              id: "q1",
              question: "Which env?",
              requiredForExecution: true,
            },
            {
              id: "q2",
              question: "Any style preference?",
              requiredForExecution: false,
            },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText("Which env?")).toBeDefined();
    expect(screen.getByText("Any style preference?")).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();

    // Only one "blocks execution" badge should be present (for the required question)
    expect(screen.getAllByText("blocks execution").length).toBe(1);
  });

  it("renders a fully populated plan with all sections present", () => {
    render(
      <PlanView
        plan={{
          planVersion: 2,
          confidence: 0.9,
          summary: "Full summary",
          requirementsTraceability: "Traces everything",
          steps: [{ id: "s1", title: "Step one", description: "Do it" }],
          assumptions: ["Assumption A"],
          risks: ["Risk A"],
          openQuestions: [
            { id: "q1", question: "Question A", requiredForExecution: true },
          ],
        }}
      />,
    );
    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("90%")).toBeDefined();
    expect(screen.getByText("Full summary")).toBeDefined();
    expect(screen.getByText("Traces everything")).toBeDefined();
    expect(screen.getByText("Step one")).toBeDefined();
    expect(screen.getByText("Assumption A")).toBeDefined();
    expect(screen.getByText("Risk A")).toBeDefined();
    expect(screen.getByText("Question A")).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();
  });
});
