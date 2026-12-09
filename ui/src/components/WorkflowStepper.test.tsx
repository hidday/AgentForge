import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";

describe("WorkflowStepper", () => {
  it("marks happy-path states before the current one as completed", () => {
    const { container } = render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Todo, Planning, PlanReview, AwaitingPlanApproval should all show the check icon
    expect(container.querySelectorAll(".bg-state-done\\/20").length).toBe(4);
  });

  it("highlights the current state label in accent color", () => {
    render(<WorkflowStepper currentState="AIReview" events={[]} />);
    const label = screen.getByText("AI Review");
    expect(label.className).toContain("text-accent");
  });

  it("marks Done as completed for every step when currentState is Done", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);
    expect(container.querySelectorAll(".bg-state-done\\/20").length).toBe(8);
  });

  it("renders a timestamp for a state present in the events list", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          {
            id: "e1",
            runId: "r1",
            eventType: "PLAN_APPROVED",
            source: "human",
            payloadJson: { to: "Implementing" },
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );
    expect(screen.getByText("just now")).toBeTruthy();
  });

  it("maps a side state (PlanRevision) onto the PlanReview step and shows the side banner", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeTruthy();
  });

  it("maps AddressingReview onto AIReview with the correct banner label", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeTruthy();
  });

  it("shows a blocked-styled banner for AIBlocked", () => {
    const { container } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );
    expect(screen.getByText("Blocked")).toBeTruthy();
    expect(container.querySelector(".bg-state-blocked")).toBeTruthy();
  });

  it("shows the clarification banner for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeTruthy();
  });

  it("does not render the side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("ignores events with no payload.to and keeps only the first timestamp for a repeated state", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          {
            id: "e0",
            runId: "r1",
            eventType: "EXECUTION_STARTED",
            source: "ai",
            payloadJson: null,
            createdAt: new Date().toISOString(),
          },
          {
            id: "e1",
            runId: "r1",
            eventType: "PLAN_APPROVED",
            source: "human",
            payloadJson: { to: "Implementing" },
            createdAt: new Date(Date.now() - 100_000).toISOString(),
          },
          {
            id: "e2",
            runId: "r1",
            eventType: "EXECUTION_STARTED",
            source: "ai",
            payloadJson: { to: "Implementing" },
            createdAt: new Date().toISOString(),
          },
        ]}
      />,
    );
    // Only one timestamp is rendered for "Implementing" (the first one seen).
    expect(screen.getAllByText(/ago$/)).toHaveLength(1);
  });
});
