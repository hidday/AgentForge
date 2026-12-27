import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord>): RunEventRecord {
  return {
    id: "ev-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "system",
    payloadJson: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("WorkflowStepper", () => {
  it("marks the first step as current and not completed when state is Todo", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);

    const label = screen.getByText("To Do");
    expect(label.className).toContain("text-accent");
    expect(label.className).not.toContain("text-state-done");

    const upcoming = screen.getByText("Planning");
    expect(upcoming.className).toContain("text-text-muted");
  });

  it("marks earlier steps as completed and the final step as current+completed (accent wins) when state is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);

    expect(screen.getByText("To Do").className).toContain("text-state-done");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("Done").className).toContain("text-accent");
  });

  it("marks steps before the current one as completed and after as upcoming", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);

    expect(screen.getByText("To Do").className).toContain("text-state-done");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("Implementing").className).toContain("text-accent");
    expect(screen.getByText("AI Review").className).toContain("text-text-muted");
    expect(screen.getByText("Human Review").className).toContain("text-text-muted");
  });

  it("renders a relative timestamp for a step that has a recorded transition event", () => {
    const events = [
      makeEvent({
        eventType: "PLAN_CREATED",
        payloadJson: { to: "Planning" },
        createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      }),
    ];
    render(<WorkflowStepper currentState="Implementing" events={events} />);

    expect(screen.getByText("5m ago")).toBeDefined();
  });

  it("maps a PlanRevision side state onto the PlanReview step (marking prior steps completed, the mapped step upcoming) and shows the 'Revising Plan' panel", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);

    expect(screen.getByText("Revising Plan")).toBeDefined();
    expect(screen.getByText("To Do").className).toContain("text-state-done");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("Plan Review").className).toContain("text-text-muted");
  });

  it("shows the 'Needs Clarification' panel with the waiting (active/pulsing) dot style, since that state's category is 'waiting'", () => {
    const { container } = render(
      <WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />,
    );

    expect(screen.getByText("Needs Clarification")).toBeDefined();
    const dot = container.querySelector(".bg-state-active.animate-pulse-dot");
    expect(dot).not.toBeNull();
  });

  it("shows the 'Blocked' panel with blocked dot styling for AIBlocked, with no matching happy-path step highlighted as current", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);

    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
    for (const label of ["To Do", "Planning", "Plan Review", "Awaiting Approval", "Implementing", "AI Review", "Human Review", "Done"]) {
      expect(screen.getByText(label).className).not.toContain("text-accent");
    }
  });

  it("maps an AddressingReview side state onto the AIReview step and shows the 'Addressing Review' panel", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("keeps the first recorded timestamp for a state and ignores later duplicate transitions to it", () => {
    const events = [
      makeEvent({
        id: "ev-1",
        payloadJson: { to: "Planning" },
        createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      }),
      makeEvent({
        id: "ev-2",
        payloadJson: { to: "Planning" },
        createdAt: new Date(Date.now() - 1 * 60 * 1000).toISOString(),
      }),
    ];
    render(<WorkflowStepper currentState="Implementing" events={events} />);

    expect(screen.getByText("10m ago")).toBeDefined();
    expect(screen.queryByText("1m ago")).toBeNull();
  });

  it("does not render a side-state panel for a normal happy-path state", () => {
    render(<WorkflowStepper currentState="ReadyForHumanReview" events={[]} />);

    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });
});
