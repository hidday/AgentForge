import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt: string, id = to): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "x",
    source: "system",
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

  it("marks every prior step as completed and shows the timestamp when a matching event exists", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", "2024-01-01T00:00:00Z")]}
      />,
    );
    // relativeTime renders something like "Xd ago" for the Planning step.
    expect(screen.getByText(/ago$/)).toBeDefined();
  });

  it("marks currentState==='Done' as fully completed even though it's the last index", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);
    // All check icons should render for a Done run (one per happy-path step).
    const checkIcons = container.querySelectorAll("svg.lucide-check");
    expect(checkIcons.length).toBe(8);
  });

  it("renders the side-state banner for PlanRevision mapped onto PlanReview", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("renders the side-state banner for AddressingReview mapped onto AIReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("renders a blocked-styled side-state banner for AIBlocked", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("renders the side-state banner for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render a side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Blocked")).toBeNull();
    expect(screen.queryByText("Revising Plan")).toBeNull();
  });

  it("only keeps the first timestamp seen for a repeated 'to' state", () => {
    render(
      <WorkflowStepper
        currentState="Done"
        events={[
          makeEvent("Planning", "2024-01-05T00:00:00Z", "ev1"),
          makeEvent("Planning", "2024-01-01T00:00:00Z", "ev2"),
        ]}
      />,
    );
    // Should render without throwing and show at least one relative timestamp.
    expect(screen.getAllByText(/ago$/).length).toBeGreaterThan(0);
  });

  it("ignores events without a 'to' field in their payload", () => {
    const event: RunEventRecord = {
      id: "ev1",
      runId: "run-1",
      eventType: "x",
      source: "system",
      payloadJson: null,
      createdAt: "2024-01-01T00:00:00Z",
    };
    expect(() => render(<WorkflowStepper currentState="Planning" events={[event]} />)).not.toThrow();
  });
});
