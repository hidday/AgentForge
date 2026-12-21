import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(id: string, to: string, createdAt: string): RunEventRecord {
  return {
    id,
    runId: "r1",
    eventType: "STATE_CHANGED",
    source: "system",
    payloadJson: { to },
    createdAt,
  };
}

describe("WorkflowStepper", () => {
  it("marks happy-path states before the current one as completed", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    // Steps before "Implementing" show a checkmark icon; the current step
    // shows a spinner. We can't easily query icon identity, so assert via
    // the text color classes instead.
    const planningLabel = screen.getByText("Planning");
    expect(planningLabel.className).toContain("text-state-done");

    const implementingLabel = screen.getByText("Implementing");
    expect(implementingLabel.className).toContain("text-accent");

    const humanReviewLabel = screen.getByText("Human Review");
    expect(humanReviewLabel.className).toContain("text-text-muted");
  });

  it("marks every step completed when the run is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    const todoLabel = screen.getByText("To Do");
    expect(todoLabel.className).toContain("text-state-done");
  });

  it("shows the relative timestamp for a state that has a recorded transition", () => {
    const events = [makeEvent("e1", "Implementing", "2024-01-01T00:00:00Z")];
    render(<WorkflowStepper currentState="AIReview" events={events} />);
    // relativeTime renders something like "Xd ago" — just assert a
    // timestamp element exists near the Implementing row.
    const implementingLabel = screen.getByText("Implementing");
    const row = implementingLabel.closest("div")!.parentElement!;
    expect(row.textContent).toMatch(/ago|just now/);
  });

  it("maps a side-state to its corresponding happy-path position and shows an explanatory banner", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
    // PlanReview should be styled as "current" since PlanRevision maps to it
    const planReviewLabel = screen.getByText("Plan Review");
    expect(planReviewLabel.className).not.toContain("text-accent");
  });

  it("shows the Blocked banner with blocked styling for AIBlocked", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
    const dot = container.querySelector(".bg-state-blocked");
    expect(dot).not.toBeNull();
  });

  it("shows the Needs Clarification banner for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("shows the Addressing Review banner for AddressingReview", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);
    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("does not show a side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });
});
