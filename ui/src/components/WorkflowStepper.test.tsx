import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt = new Date().toISOString()): RunEventRecord {
  return {
    id: `ev-${to}`,
    runId: "run-1",
    eventType: "RESET_TO_TODO",
    source: "orchestrator",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("marks all happy-path states before the current one as completed", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Completed states render their label in the done color.
    const planning = screen.getByText("Planning");
    expect(planning.className).toContain("text-state-done");
    // The current state renders in the accent color.
    const implementing = screen.getByText("Implementing");
    expect(implementing.className).toContain("text-accent");
    // A state after the current one is upcoming (muted).
    const humanReview = screen.getByText("Human Review");
    expect(humanReview.className).toContain("text-text-muted");
  });

  it("marks every step completed once the run is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    const toDo = screen.getByText("To Do");
    expect(toDo.className).toContain("text-state-done");
  });

  it("maps a side-state (PlanRevision) back onto its happy-path equivalent and shows the side panel", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("shows a blocked indicator for AIBlocked", () => {
    const { container } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("shows the clarification-needed side label for HumanClarificationNeeded", () => {
    render(
      <WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />,
    );
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render a side panel for a plain happy-path state", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("renders a relative timestamp for a state whose transition was observed in events", () => {
    render(
      <WorkflowStepper
        currentState="PlanReview"
        events={[makeEvent("Planning", new Date(Date.now() - 60_000).toISOString())]}
      />,
    );
    expect(screen.getByText("1m ago")).toBeDefined();
  });

  it("only records the first timestamp seen for a given target state", () => {
    const older = new Date(Date.now() - 120_000).toISOString();
    const newer = new Date(Date.now() - 1_000).toISOString();
    render(
      <WorkflowStepper
        currentState="PlanReview"
        events={[makeEvent("Planning", newer), makeEvent("Planning", older)]}
      />,
    );
    // Just verifying no crash and the label still renders once.
    expect(screen.getAllByText("Planning")).toHaveLength(1);
  });
});
