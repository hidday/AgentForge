import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt: string): RunEventRecord {
  return {
    id: `ev-${to}`,
    runId: "run-1",
    eventType: "run:state-changed",
    source: "system",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("renders all happy-path step labels", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);

    expect(screen.getByText("To Do")).toBeDefined();
    expect(screen.getByText("Planning")).toBeDefined();
    expect(screen.getByText("Plan Review")).toBeDefined();
    expect(screen.getByText("Awaiting Approval")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
    expect(screen.getByText("AI Review")).toBeDefined();
    expect(screen.getByText("Human Review")).toBeDefined();
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("shows the relative timestamp for a state that has a recorded transition", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", new Date().toISOString())]}
      />,
    );

    expect(screen.getByText("just now")).toBeDefined();
  });

  it("marks states before the current one as completed and the rest as upcoming", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);

    const planningLabel = screen.getByText("Planning");
    expect(planningLabel.className).toContain("text-state-done");

    const reviewLabel = screen.getByText("Human Review");
    expect(reviewLabel.className).toContain("text-text-muted");

    const currentLabel = screen.getByText("Implementing");
    expect(currentLabel.className).toContain("text-accent");
  });

  it("marks every happy-path step completed when the run is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);

    const planningLabel = screen.getByText("Planning");
    expect(planningLabel.className).toContain("text-state-done");
  });

  it("shows a side-state banner with 'Revising Plan' for PlanRevision", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("shows a side-state banner with 'Addressing Review' for AddressingReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("shows a side-state banner with 'Blocked' for AIBlocked", () => {
    render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
  });

  it("shows a side-state banner with 'Needs Clarification' for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render a side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("ignores events whose payload has no 'to' field", () => {
    const malformed: RunEventRecord = {
      id: "ev-bad",
      runId: "run-1",
      eventType: "run:state-changed",
      source: "system",
      payloadJson: {},
      createdAt: new Date().toISOString(),
    };
    expect(() =>
      render(<WorkflowStepper currentState="Planning" events={[malformed]} />),
    ).not.toThrow();
  });
});
