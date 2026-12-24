import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function event(
  eventType: string,
  to: string,
  createdAt: string,
  id = `${eventType}-${to}`,
): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType,
    source: "system",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("marks all happy-path steps up to and including the current one as completed", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Completed steps render the done-colored label text
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("Plan Review").className).toContain("text-state-done");
    // The current step is highlighted with the accent color, not marked done
    expect(screen.getByText("Implementing").className).toContain("text-accent");
    // A step after the current one is upcoming (muted)
    expect(screen.getByText("AI Review").className).toContain("text-text-muted");
  });

  it("marks every prior step completed when currentState is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    expect(screen.getByText("Human Review").className).toContain("text-state-done");
    // The final row is both completed and current; current-state styling wins
    // the tailwind-merge resolution since it's applied last.
    expect(screen.getByText("Done").className).toContain("text-accent");
  });

  it("renders the relative timestamp for a step that has a matching event", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[event("PLAN_CREATED", "Planning", "2020-01-01T00:00:00Z")]}
      />,
    );
    // relativeTime() of a far-past date renders as "Nd ago"
    expect(screen.getByText(/ago$/)).toBeDefined();
  });

  it("keeps the earliest timestamp when multiple events target the same state", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          event("PLAN_CREATED", "Planning", "2020-01-01T00:00:00Z", "e1"),
          event("PLAN_REVISED", "Planning", "2024-06-01T00:00:00Z", "e2"),
        ]}
      />,
    );
    // Only one timestamp renders for the Planning row (the first-seen one is kept)
    expect(screen.getAllByText(/ago$/)).toHaveLength(1);
  });

  it("does not record a timestamp for an event with no 'to' in its payload", () => {
    const { container } = render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          { id: "e1", runId: "r1", eventType: "X", source: "s", payloadJson: {}, createdAt: "2020-01-01T00:00:00Z" },
        ]}
      />,
    );
    expect(container.textContent).not.toMatch(/ago/);
  });

  it("shows a side-state panel with 'Revising Plan' for PlanRevision", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
    // The side state maps onto the PlanReview index for completion math, so
    // the step before it (Planning) reads as completed...
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    // ...while PlanReview itself (not yet reached) is still upcoming.
    expect(screen.getByText("Plan Review").className).toContain("text-text-muted");
  });

  it("shows a side-state panel with 'Blocked' for AIBlocked, using blocked styling", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("shows a side-state panel with 'Needs Clarification' for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("shows a side-state panel with 'Addressing Review' for AddressingReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("renders no side-state panel for a plain happy-path state", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });
});
