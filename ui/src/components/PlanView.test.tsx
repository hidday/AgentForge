import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders nothing distinguishing for an empty plan", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText(/Steps|Assumptions|Risks|Open Questions/)).toBeNull();
  });

  it("shows the plan version when present", () => {
    render(<PlanView plan={{ planVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it.each([
    [0.9, "bg-state-done"],
    [0.5, "bg-state-waiting"],
    [0.1, "bg-state-blocked"],
  ])("colors the confidence bar for confidence=%s", (confidence, expectedClass) => {
    const { container } = render(<PlanView plan={{ confidence }} />);
    expect(screen.getByText(`${Math.round(confidence * 100)}%`)).toBeDefined();
    expect(container.querySelector(`.${expectedClass}`)).not.toBeNull();
  });

  it("renders the summary as markdown", () => {
    render(<PlanView plan={{ summary: "A concise summary." }} />);
    expect(screen.getByText("A concise summary.")).toBeDefined();
  });

  it("renders requirements traceability section when present", () => {
    render(<PlanView plan={{ requirementsTraceability: "Covers req 1 and 2." }} />);
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText("Covers req 1 and 2.")).toBeDefined();
  });

  it("renders numbered steps with title and description", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Step one", description: "Do the thing" },
            { id: "s2", title: "Step two", description: "Do another thing" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Steps")).toBeDefined();
    expect(screen.getByText("Step one")).toBeDefined();
    expect(screen.getByText("Do the thing")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
  });

  it("renders the assumptions list", () => {
    render(<PlanView plan={{ assumptions: ["Users are authenticated", "DB is seeded"] }} />);
    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText("Users are authenticated")).toBeDefined();
    expect(screen.getByText("DB is seeded")).toBeDefined();
  });

  it("renders the risks list", () => {
    render(<PlanView plan={{ risks: ["Might break migration"] }} />);
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText("Might break migration")).toBeDefined();
  });

  it("renders open questions, marking ones required for execution", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Which env?", requiredForExecution: true },
            { id: "q2", question: "Optional nice-to-have?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText("Which env?")).toBeDefined();
    expect(screen.getAllByText("blocks execution")).toHaveLength(1);
  });
});
