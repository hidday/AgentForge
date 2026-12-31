import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders the plan version and confidence bar when present", () => {
    render(<PlanView plan={{ planVersion: 3, confidence: 0.85 }} />);
    expect(screen.getByText("v3")).toBeDefined();
    expect(screen.getByText("85%")).toBeDefined();
  });

  it("omits the version and confidence display when absent", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText(/^v\d/)).toBeNull();
    expect(screen.queryByText(/%$/)).toBeNull();
  });

  it("renders the summary as markdown", () => {
    render(<PlanView plan={{ summary: "This is the **plan** summary" }} />);
    expect(screen.getByText("plan").tagName).toBe("STRONG");
  });

  it("renders requirements traceability when present", () => {
    render(<PlanView plan={{ requirementsTraceability: "Covers req-1" }} />);
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText("Covers req-1")).toBeDefined();
  });

  it("renders numbered steps with title and description", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Set up DB", description: "Create the schema" },
            { id: "s2", title: "Write API", description: "Add routes" },
          ],
        }}
      />,
    );

    expect(screen.getByText("Set up DB")).toBeDefined();
    expect(screen.getByText("Create the schema")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
  });

  it("does not render a Steps section when there are no steps", () => {
    render(<PlanView plan={{ steps: [] }} />);
    expect(screen.queryByText("Steps")).toBeNull();
  });

  it("renders assumptions and risks lists", () => {
    render(
      <PlanView
        plan={{
          assumptions: ["Node 22 is available"],
          risks: ["Migration could fail"],
        }}
      />,
    );

    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText("Node 22 is available")).toBeDefined();
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText("Migration could fail")).toBeDefined();
  });

  it("marks an open question as blocking execution when requiredForExecution is true", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Which env?", requiredForExecution: true },
            { id: "q2", question: "Any budget cap?", requiredForExecution: false },
          ],
        }}
      />,
    );

    expect(screen.getAllByText("blocks execution")).toHaveLength(1);
    expect(screen.getByText("Which env?")).toBeDefined();
    expect(screen.getByText("Any budget cap?")).toBeDefined();
  });

  it("colors the confidence bar red for low confidence", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.2 }} />);
    const fill = container.querySelector(".h-full.rounded-full");
    expect(fill!.className).toContain("state-blocked");
  });

  it("colors the confidence bar yellow for medium confidence", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.5 }} />);
    const fill = container.querySelector(".h-full.rounded-full");
    expect(fill!.className).toContain("state-waiting");
  });

  it("renders nothing extra for a completely empty plan beyond the header row", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelectorAll("h4")).toHaveLength(0);
  });
});
