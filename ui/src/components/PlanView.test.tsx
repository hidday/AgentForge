import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

describe("PlanView", () => {
  it("renders without a version badge when planVersion is absent", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText(/^v\d/)).toBeNull();
  });

  it("renders the plan version badge", () => {
    render(<PlanView plan={{ planVersion: 2 }} />);
    expect(screen.getByText("v2")).toBeDefined();
  });

  it("does not render a confidence bar when confidence is absent", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelector(".bg-state-done, .bg-state-waiting, .bg-state-blocked")).toBeNull();
  });

  it("renders a done-colored confidence bar and percentage for high confidence", () => {
    render(<PlanView plan={{ confidence: 0.9 }} />);
    expect(screen.getByText("90%")).toBeDefined();
  });

  it("renders a waiting-colored confidence bar for mid confidence", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();
  });

  it("renders a blocked-colored confidence bar for low confidence", () => {
    const { container } = render(<PlanView plan={{ confidence: 0.2 }} />);
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("renders the summary via Markdown", () => {
    render(<PlanView plan={{ summary: "Plan summary text" }} />);
    expect(screen.getByTestId("markdown-content").textContent).toBe("Plan summary text");
  });

  it("renders requirements traceability section only when present", () => {
    render(<PlanView plan={{ requirementsTraceability: "Covers req-1, req-2" }} />);
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
  });

  it("omits requirements traceability section when absent", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText("Requirements Traceability")).toBeNull();
  });

  it("renders numbered steps with title and markdown description", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Set up DB", description: "Create tables" },
            { id: "s2", title: "Write API", description: "Add endpoints" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Steps")).toBeDefined();
    expect(screen.getByText("Set up DB")).toBeDefined();
    expect(screen.getByText("Write API")).toBeDefined();
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
  });

  it("omits the steps section when steps is empty", () => {
    render(<PlanView plan={{ steps: [] }} />);
    expect(screen.queryByText("Steps")).toBeNull();
  });

  it("renders assumptions list", () => {
    render(<PlanView plan={{ assumptions: ["Assume A", "Assume B"] }} />);
    expect(screen.getByText("Assumptions")).toBeDefined();
  });

  it("renders risks list", () => {
    render(<PlanView plan={{ risks: ["Risk one"] }} />);
    expect(screen.getByText("Risks")).toBeDefined();
  });

  it("renders open questions with blocks-execution marker for required questions", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Which env?", requiredForExecution: true },
            { id: "q2", question: "Any style prefs?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText("blocks execution")).toBeDefined();
  });

  it("omits open questions section when there are none", () => {
    render(<PlanView plan={{ openQuestions: [] }} />);
    expect(screen.queryByText("Open Questions")).toBeNull();
  });
});
