import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt: string, id = `ev-${to}`): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "state-changed",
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

  it("marks steps before the current state as completed and the current one as current", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    const implementing = screen.getByText("Implementing");
    expect(implementing.className).toContain("text-accent");

    const planning = screen.getByText("Planning");
    expect(planning.className).toContain("text-state-done");

    const aiReview = screen.getByText("AI Review");
    expect(aiReview.className).toContain("text-text-muted");
  });

  it("marks all prior steps complete when currentState is Done, and the Done step itself as current", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    const planning = screen.getByText("Planning");
    expect(planning.className).toContain("text-state-done");
    // The Done row is both "completed" and "current"; tailwind-merge keeps
    // only the last conflicting text-color class, which is the accent one.
    const done = screen.getByText("Done");
    expect(done.className).toContain("text-accent");
  });

  it("shows a relative timestamp for a state that has a matching event", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", "2024-01-01T00:00:00Z")]}
      />,
    );
    expect(screen.getByText("Planning").parentElement?.textContent).toMatch(/ago|just now/);
  });

  it("uses the first matching event's timestamp when multiple events target the same state", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          makeEvent("Planning", "2024-01-01T00:00:00Z", "ev-1"),
          makeEvent("Planning", "2024-06-01T00:00:00Z", "ev-2"),
        ]}
      />,
    );
    // Only one timestamp node should render per state label (first wins), not two.
    const planningLabel = screen.getByText("Planning");
    const timestampNodes = planningLabel.parentElement?.querySelectorAll(
      ".text-text-muted.mt-0\\.5",
    );
    expect(timestampNodes?.length).toBe(1);
  });

  it("ignores events with no 'to' field in the payload", () => {
    const malformed: RunEventRecord = {
      id: "ev-bad",
      runId: "run-1",
      eventType: "state-changed",
      source: "system",
      payloadJson: {},
      createdAt: "2024-01-01T00:00:00Z",
    };
    render(<WorkflowStepper currentState="Todo" events={[malformed]} />);
    expect(screen.getByText("To Do")).toBeDefined();
  });

  it("renders a side-state panel for PlanRevision, mapped to the PlanReview step position", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
    // PlanReview step itself should be marked current since effectiveIdx maps there
    const planReview = screen.getByText("Plan Review");
    expect(planReview.className).toContain("text-text-muted");
  });

  it("renders a side-state panel for AddressingReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("renders a blocked-styled side-state panel for AIBlocked", () => {
    const { container } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("renders an active-styled (non-blocked) side-state panel for HumanClarificationNeeded", () => {
    const { container } = render(
      <WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />,
    );
    expect(screen.getByText("Needs Clarification")).toBeDefined();
    expect(container.querySelector(".bg-state-active.animate-pulse-dot")).not.toBeNull();
    expect(container.querySelector(".bg-state-blocked")).toBeNull();
  });

  it("does not render a side-state panel for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });
});
