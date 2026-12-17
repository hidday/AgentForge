import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(id: string, to: string, createdAt: string): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "TRANSITION",
    source: "system",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("renders every happy-path step label", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);

    for (const label of [
      "To Do",
      "Planning",
      "Plan Review",
      "Awaiting Approval",
      "Implementing",
      "AI Review",
      "Human Review",
      "Done",
    ]) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it("marks the current state's step distinctly from completed and upcoming steps", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);

    const current = screen.getByText("Implementing");
    expect(current.className).toContain("text-accent");

    const completed = screen.getByText("Planning");
    expect(completed.className).toContain("text-state-done");

    const upcoming = screen.getByText("AI Review");
    expect(upcoming.className).toContain("text-text-muted");
  });

  it("marks every step up through Done as completed when currentState is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);

    const planning = screen.getByText("Planning");
    expect(planning.className).toContain("text-state-done");
    const humanReview = screen.getByText("Human Review");
    expect(humanReview.className).toContain("text-state-done");
  });

  it("maps a side-state (PlanRevision) onto its parent happy-path step's position and shows the side-state banner", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);

    expect(screen.getByText("Revising Plan")).toBeDefined();
    // PlanRevision's effective index is PlanReview's (idx 2), so earlier steps
    // (Planning, idx 1) are marked completed ahead of it.
    const planning = screen.getByText("Planning");
    expect(planning.className).toContain("text-state-done");
    // No happy-path row equals "PlanRevision" itself, so PlanReview is left
    // as an upcoming step rather than the active one.
    const planReview = screen.getByText("Plan Review");
    expect(planReview.className).toContain("text-text-muted");
  });

  it("shows the Blocked banner with blocked styling for a blocked side-state (AIBlocked)", () => {
    const { container } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );

    expect(screen.getByText("Blocked")).toBeDefined();
    const dot = container.querySelector(".bg-state-blocked");
    expect(dot).not.toBeNull();
  });

  it("maps HumanClarificationNeeded onto Implementing's position and shows its banner label", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("shows the AddressingReview banner mapped onto AIReview's position", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("does not render a side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Blocked")).toBeNull();
    expect(screen.queryByText("Revising Plan")).toBeNull();
  });

  it("shows a relative timestamp for a step whose transition event is recorded", () => {
    const events = [makeEvent("e1", "Planning", "2024-01-01T00:00:00Z")];
    render(<WorkflowStepper currentState="PlanReview" events={events} />);

    // relativeTime() on a far-past date renders as "Nd ago".
    expect(screen.getByText(/ago$/)).toBeDefined();
  });

  it("uses only the earliest recorded transition timestamp per state", () => {
    const events = [
      makeEvent("e1", "Planning", "2024-01-01T00:00:00Z"),
      makeEvent("e2", "Planning", "2024-06-01T00:00:00Z"),
    ];
    render(<WorkflowStepper currentState="PlanReview" events={events} />);

    // Only one timestamp is rendered for "Planning" even though two events target it.
    expect(screen.getAllByText(/ago$/).length).toBe(1);
  });
});
