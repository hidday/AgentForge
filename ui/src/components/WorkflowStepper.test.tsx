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
  it("renders every happy-path step label", () => {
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

  it("shows a relative timestamp for a step that has a matching event", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", "2024-01-01T00:00:00Z")]}
      />,
    );
    const planningLabel = screen.getByText("Planning");
    expect(planningLabel.parentElement?.textContent).toMatch(/ago|just now/);
  });

  it("marks every earlier happy-path step as completed once state is Done", () => {
    render(<WorkflowStepper currentState="Done" events={[]} />);
    const todoLabel = screen.getByText("To Do");
    expect(todoLabel.className).toContain("text-state-done");
    const planningLabel = screen.getByText("Planning");
    expect(planningLabel.className).toContain("text-state-done");
  });

  it("marks the current step distinctly from completed and upcoming steps", () => {
    render(<WorkflowStepper currentState="Implementing" events={[]} />);
    expect(screen.getByText("Implementing").className).toContain("text-accent");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    expect(screen.getByText("AI Review").className).toContain("text-text-muted");
  });

  it.each([
    ["PlanRevision", "Revising Plan"],
    ["AddressingReview", "Addressing Review"],
    ["AIBlocked", "Blocked"],
    ["HumanClarificationNeeded", "Needs Clarification"],
  ])("shows a side-state banner for %s", (state, label) => {
    render(<WorkflowStepper currentState={state} events={[]} />);
    expect(screen.getByText(label)).toBeDefined();
  });

  it("does not show a side-state banner for a happy-path state", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
  });

  it("uses the blocked dot color for a blocked side state and the active dot otherwise", () => {
    const { container: blockedContainer } = render(
      <WorkflowStepper currentState="AIBlocked" events={[]} />,
    );
    expect(blockedContainer.querySelector(".bg-state-blocked")).not.toBeNull();

    const { container: revisionContainer } = render(
      <WorkflowStepper currentState="PlanRevision" events={[]} />,
    );
    expect(revisionContainer.querySelector(".animate-pulse-dot")).not.toBeNull();
  });

  it("only uses the first event's timestamp when multiple events target the same state", () => {
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          makeEvent("Planning", "2024-01-01T00:00:00Z"),
          makeEvent("Planning", "2099-01-01T00:00:00Z"),
        ]}
      />,
    );
    // Only one timestamp (the first event's, from 2024) should be rendered for "Planning".
    expect(screen.queryAllByText(/ago|just now/).length).toBe(1);
  });
});
