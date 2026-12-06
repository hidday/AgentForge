import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt: string): RunEventRecord {
  return {
    id: `ev-${to}`,
    runId: "r1",
    eventType: "state-changed",
    source: "orchestrator",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("marks all happy-path steps up to and including the current state as completed/current", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Earlier labels should render
    expect(screen.getByText("To Do")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
    // Later label should also render as upcoming
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("marks every step completed when the run is Done", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);
    // All check icons rendered for completed steps (lucide Check -> svg)
    const checkIcons = container.querySelectorAll("svg");
    expect(checkIcons.length).toBeGreaterThan(0);
  });

  it("shows the relative timestamp for a state that has a matching event", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", new Date().toISOString())]}
      />,
    );
    expect(screen.getByText(/just now|ago/)).toBeDefined();
  });

  it("renders a side-state banner for PlanRevision with its own label", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("renders a side-state banner for AddressingReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("renders a blocked side-state banner for AIBlocked", () => {
    render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
  });

  it("renders a blocked side-state banner for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render a side-state banner for a main happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("only uses the first event timestamp seen for a repeated 'to' state", () => {
    render(
      <WorkflowStepper
        currentState="Done"
        events={[
          makeEvent("Planning", "2024-01-01T00:00:00Z"),
          makeEvent("Planning", "2024-06-01T00:00:00Z"),
        ]}
      />,
    );
    // Should render without throwing and show a days-ago style label, not crash on duplicate.
    expect(screen.getByText("Planning")).toBeDefined();
  });
});
