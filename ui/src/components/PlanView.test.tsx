import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders the plan version and confidence percentage", () => {
    render(
      <PlanView
        plan={{ planVersion: 3, confidence: 0.82, summary: "Do the thing" }}
      />,
    );
    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText("82%")).toBeTruthy();
    expect(screen.getByText("Do the thing")).toBeTruthy();
  });

  it("omits the version badge when planVersion is absent", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.textContent).not.toContain("v");
  });

  it("applies the blocked confidence color below 0.4", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.1 }} />);
    const bar = container.querySelector(".bg-state-blocked");
    expect(bar).toBeTruthy();
  });

  it("applies the waiting confidence color between 0.4 and 0.7", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).toBeTruthy();
  });

  it("applies the done confidence color at or above 0.7", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).toBeTruthy();
  });

  it("renders requirements traceability when present", () => {
    render(<PlanView plan={{ requirementsTraceability: "Covers REQ-1" }} />);
    expect(screen.getByText("Requirements Traceability")).toBeTruthy();
    expect(screen.getByText("Covers REQ-1")).toBeTruthy();
  });

  it("renders numbered steps with title and description", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Step One", description: "Do A" },
            { id: "s2", title: "Step Two", description: "Do B" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Step One")).toBeTruthy();
    expect(screen.getByText("Step Two")).toBeTruthy();
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText("2.")).toBeTruthy();
  });

  it("renders assumptions as a list", () => {
    render(<PlanView plan={{ assumptions: ["Assumption A", "Assumption B"] }} />);
    expect(screen.getByText("Assumptions")).toBeTruthy();
    expect(screen.getByText("Assumption A")).toBeTruthy();
    expect(screen.getByText("Assumption B")).toBeTruthy();
  });

  it("renders risks as a list", () => {
    render(<PlanView plan={{ risks: ["Risk A"] }} />);
    expect(screen.getByText("Risks")).toBeTruthy();
    expect(screen.getByText("Risk A")).toBeTruthy();
  });

  it("renders open questions with a blocks-execution marker when required", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "What env?", requiredForExecution: true },
            { id: "q2", question: "Optional?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeTruthy();
    expect(screen.getByText("What env?")).toBeTruthy();
    expect(screen.getByText("blocks execution")).toBeTruthy();
    expect(screen.getByText("Optional?")).toBeTruthy();
  });

  it("renders no optional sections when the plan has none of those fields", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText("Steps")).toBeNull();
    expect(screen.queryByText("Assumptions")).toBeNull();
    expect(screen.queryByText("Risks")).toBeNull();
    expect(screen.queryByText("Open Questions")).toBeNull();
  });
});
