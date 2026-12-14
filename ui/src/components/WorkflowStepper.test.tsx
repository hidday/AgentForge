import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string | undefined, createdAt: string, id = "e1"): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "state_transition",
    source: "orchestrator",
    payloadJson: to === undefined ? null : { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("marks every happy-path step completed when the run is Done", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);
    expect(container.getElementsByClassName("bg-state-done/20").length).toBe(8);
    expect(container.getElementsByClassName("bg-accent/20").length).toBe(0);
  });

  it("marks steps before the current state completed and the current one as in-progress", () => {
    const { container } = render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Todo, Planning, PlanReview, AwaitingPlanApproval precede Implementing
    expect(container.getElementsByClassName("bg-state-done/20").length).toBe(4);
    expect(container.getElementsByClassName("bg-accent/20").length).toBe(1);
    // AIReview, ReadyForHumanReview, Done remain upcoming
    expect(container.getElementsByClassName("bg-surface").length).toBe(3);

    const label = screen.getByText("Implementing");
    expect(label.className).toContain("text-accent");
  });

  it("treats a side state (PlanRevision) as not-yet-reaching its mapped step", () => {
    const { container } = render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    // Only Todo and Planning are strictly before PlanReview's index
    expect(container.getElementsByClassName("bg-state-done/20").length).toBe(2);
    // Nothing is marked "current" since PlanRevision never equals a happy-path label
    expect(container.getElementsByClassName("bg-accent/20").length).toBe(0);
    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("shows an 'Addressing Review' side-panel for the AddressingReview side state", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("shows a blocked side-panel with a static dot for AIBlocked", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.getElementsByClassName("bg-state-blocked").length).toBe(1);
    expect(container.getElementsByClassName("animate-pulse-dot").length).toBe(0);
  });

  it("shows a pulsing side-panel dot for HumanClarificationNeeded (not categorized as 'blocked')", () => {
    const { container } = render(
      <WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />,
    );
    expect(screen.getByText("Needs Clarification")).toBeDefined();
    expect(container.getElementsByClassName("bg-state-blocked").length).toBe(0);
    expect(container.getElementsByClassName("animate-pulse-dot").length).toBe(1);
  });

  it("does not render a side-panel for a normal happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("shows a relative timestamp for the first transition event into a state, ignoring later duplicates", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    const justNow = new Date().toISOString();
    const events = [makeEvent("Todo", fiveMinAgo, "e1"), makeEvent("Todo", justNow, "e2")];

    render(<WorkflowStepper currentState="Planning" events={events} />);
    expect(screen.getByText("5m ago")).toBeDefined();
    expect(screen.queryByText("just now")).toBeNull();
  });

  it("ignores events with no 'to' field in the payload without crashing", () => {
    const events = [makeEvent(undefined, new Date().toISOString())];
    expect(() =>
      render(<WorkflowStepper currentState="Todo" events={events} />),
    ).not.toThrow();
  });
});
