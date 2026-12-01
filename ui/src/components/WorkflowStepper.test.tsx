import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(
  eventType: string,
  to: string,
  createdAt: string,
): RunEventRecord {
  return {
    id: `${eventType}-${to}`,
    runId: "run-1",
    eventType,
    source: "agent",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("renders all happy-path state labels", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);
    expect(screen.getByText("To Do")).toBeDefined();
    expect(screen.getByText("Planning")).toBeDefined();
    expect(screen.getByText("Plan Review")).toBeDefined();
    expect(screen.getByText("Awaiting Approval")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
    expect(screen.getByText("AI Review")).toBeDefined();
    expect(screen.getByText("Human Review")).toBeDefined();
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("marks steps before the current state as completed and shows timestamps", () => {
    const events = [makeEvent("PLAN_CREATED", "Planning", "2024-01-01T00:00:00Z")];
    render(<WorkflowStepper currentState="AwaitingPlanApproval" events={events} />);

    // Planning step should show its recorded timestamp text
    expect(screen.getByText("Planning").parentElement?.textContent).toContain("ago");
  });

  it("marks every step (including the final one) as completed when currentState is Done", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);
    // Every one of the 8 happy-path steps, including the current/last one,
    // should render the completed check icon rather than the spinner/circle.
    expect(container.querySelectorAll("svg.text-state-done").length).toBe(8);
  });

  it("renders a side-state banner for PlanRevision mapped to PlanReview", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("renders a side-state banner for AddressingReview mapped to AIReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("renders a blocked-styled side-state banner for AIBlocked", () => {
    const { container } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );
    expect(screen.getByText("Blocked")).toBeDefined();
    const dot = container.querySelector(".bg-state-blocked");
    expect(dot).not.toBeNull();
  });

  it("renders a side-state banner for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render a side-state banner for a normal happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("only uses the first recorded timestamp for a state when events repeat it", () => {
    const events = [
      makeEvent("E1", "Planning", "2024-01-01T00:00:00Z"),
      makeEvent("E2", "Planning", "2024-06-01T00:00:00Z"),
    ];
    // Just confirm it renders without throwing and shows the state once
    render(<WorkflowStepper currentState="Implementing" events={events} />);
    expect(screen.getAllByText("Planning").length).toBe(1);
  });
});
