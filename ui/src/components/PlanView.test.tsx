import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders nothing extra for a minimal/empty plan payload", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.textContent).toBe("");
  });

  it("renders the plan version when present", () => {
    render(<PlanView plan={{ planVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("renders a confidence bar and percentage when confidence is present", () => {
    render(<PlanView plan={{ confidence: 0.85 }} />);
    expect(screen.getByText("85%")).toBeDefined();
  });

  it("colors the confidence bar red below 0.4", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.2 }} />);
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("colors the confidence bar amber between 0.4 and 0.7", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();
  });

  it("colors the confidence bar green at or above 0.7", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });

  it("renders the summary as markdown", () => {
    render(<PlanView plan={{ summary: "Do the thing" }} />);
    expect(screen.getByText("Do the thing")).toBeDefined();
  });

  it("renders requirements traceability", () => {
    render(<PlanView plan={{ requirementsTraceability: "Covers REQ-1 and REQ-2" }} />);
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText("Covers REQ-1 and REQ-2")).toBeDefined();
  });

  it("renders steps in order with their titles and descriptions", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Step one", description: "Do step one" },
            { id: "s2", title: "Step two", description: "Do step two" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Steps")).toBeDefined();
    expect(screen.getByText("Step one")).toBeDefined();
    expect(screen.getByText("Step two")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
  });

  it("renders assumptions as a bulleted list", () => {
    render(<PlanView plan={{ assumptions: ["Assumption A", "Assumption B"] }} />);
    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText("Assumption A")).toBeDefined();
    expect(screen.getByText("Assumption B")).toBeDefined();
  });

  it("renders risks as a bulleted list", () => {
    render(<PlanView plan={{ risks: ["Risk A"] }} />);
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText("Risk A")).toBeDefined();
  });

  it("renders open questions and flags required-for-execution ones", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Required question?", requiredForExecution: true },
            { id: "q2", question: "Optional question?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText("Required question?")).toBeDefined();
    expect(screen.getByText("Optional question?")).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();
  });

  it("does not show 'blocks execution' for an optional-only question", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Optional question?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.queryByText("blocks execution")).toBeNull();
  });

  it("renders a full plan payload with every section present", () => {
    render(
      <PlanView
        plan={{
          planVersion: 1,
          confidence: 0.75,
          summary: "Summary text",
          requirementsTraceability: "Trace text",
          steps: [{ id: "s1", title: "Title", description: "Desc" }],
          assumptions: ["A"],
          risks: ["R"],
          openQuestions: [{ id: "q1", question: "Q?", requiredForExecution: true }],
        }}
      />,
    );
    expect(screen.getByText("v1")).toBeDefined();
    expect(screen.getByText("75%")).toBeDefined();
    expect(screen.getByText("Summary text")).toBeDefined();
  });
});
