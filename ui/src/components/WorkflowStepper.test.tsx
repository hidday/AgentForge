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
  it("marks all happy-path steps up to the current one as completed and the rest upcoming", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    expect(screen.getByText("Implementing").className).toContain("text-accent");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("Human Review").className).toContain("text-text-muted");
  });

  it("marks every earlier step completed once Done, with Done itself shown as current", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    // Done is both the "completed" terminal step and the "current" step; the
    // current-step accent styling takes precedence in the merged classes.
    expect(screen.getByText("Done").className).toContain("text-accent");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
  });

  it("shows a timestamp next to a step once a matching state-change event exists", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", "2024-01-01T00:00:00Z")]}
      />,
    );
    // relativeTime renders something like "Xd ago" / "just now" next to "Planning"
    const planningLabel = screen.getByText("Planning");
    const stepContainer = planningLabel.closest("div.min-w-0");
    expect(stepContainer?.textContent).not.toBe("Planning");
  });

  it("maps a side state (PlanRevision) onto its parent step and shows the side-state banner", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);
    expect(screen.getByText("Revising Plan")).toBeDefined();
    // The parent step (Plan Review) should render, since PlanRevision is not itself in the happy path
    expect(screen.getByText("Plan Review")).toBeDefined();
  });

  it("shows the blocked banner styling for AIBlocked", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("shows the clarification-needed banner text for HumanClarificationNeeded", () => {
    render(<WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />);
    expect(screen.getByText("Needs Clarification")).toBeDefined();
  });

  it("does not render the side-state banner for a normal happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });
});
