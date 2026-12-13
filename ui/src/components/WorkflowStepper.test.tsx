import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { WorkflowStepper } from "./WorkflowStepper.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(to: string, createdAt: string, id = `ev-${to}-${createdAt}`): RunEventRecord {
  return {
    id,
    runId: "run-1",
    eventType: "state_transition",
    source: "system",
    payloadJson: { to },
    createdAt,
  };
}

const HAPPY_PATH_LABELS: Record<string, string> = {
  Todo: "To Do",
  Planning: "Planning",
  PlanReview: "Plan Review",
  AwaitingPlanApproval: "Awaiting Approval",
  Implementing: "Implementing",
  AIReview: "AI Review",
  ReadyForHumanReview: "Human Review",
  Done: "Done",
};
const HAPPY_PATH_ORDER = Object.keys(HAPPY_PATH_LABELS);

function stepContainer(label: string): HTMLElement {
  return screen.getByText(label).closest("div.relative") as HTMLElement;
}

describe("WorkflowStepper", () => {
  it("renders the Workflow heading and every happy-path step label", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);
    expect(screen.getByText("Workflow")).toBeDefined();
    for (const label of Object.values(HAPPY_PATH_LABELS)) {
      expect(screen.getByText(label)).toBeDefined();
    }
  });

  it("marks only the first step as current, with the rest upcoming, for the first boundary state (Todo)", () => {
    render(<WorkflowStepper currentState="Todo" events={[]} />);

    const todoStep = stepContainer("To Do");
    expect(todoStep.querySelector(".animate-spin")).not.toBeNull();
    expect(todoStep.textContent).toContain("To Do");
    // Current step label should use the accent color class
    expect(screen.getByText("To Do").className).toContain("text-accent");

    for (const label of Object.values(HAPPY_PATH_LABELS)) {
      if (label === "To Do") continue;
      expect(screen.getByText(label).className).toContain("text-text-muted");
    }
  });

  it.each([
    ["Planning", 1],
    ["PlanReview", 2],
    ["AwaitingPlanApproval", 3],
    ["Implementing", 4],
    ["AIReview", 5],
    ["ReadyForHumanReview", 6],
  ])("for state=%s, marks prior steps completed, itself current, and later steps upcoming", (state, idx) => {
    render(<WorkflowStepper currentState={state} events={[]} />);

    HAPPY_PATH_ORDER.forEach((s, i) => {
      const label = HAPPY_PATH_LABELS[s]!;
      const el = screen.getByText(label);
      if (i < idx) {
        expect(el.className).toContain("text-state-done");
      } else if (i === idx) {
        expect(el.className).toContain("text-accent");
      } else {
        expect(el.className).toContain("text-text-muted");
      }
    });
  });

  it("marks every step completed (checkmark, no spinner) for the last boundary state (Done)", () => {
    const { container } = render(<WorkflowStepper currentState="Done" events={[]} />);

    for (const label of Object.values(HAPPY_PATH_LABELS)) {
      if (label === "Done") continue;
      expect(screen.getByText(label).className).toContain("text-state-done");
    }
    // The Done step itself is both completed and current; the current-step accent
    // color class wins out (it is applied after the completed class), but the icon
    // still renders as the completed checkmark rather than the spinner.
    expect(screen.getByText("Done").className).toContain("text-accent");
    const doneStep = stepContainer("Done");
    expect(doneStep.querySelector(".animate-spin")).toBeNull();
    expect(doneStep.textContent).toContain("Done");

    // No step anywhere should show the active spinner once the run is Done.
    expect(container.querySelector(".animate-spin")).toBeNull();
  });

  it("does not render the side-state panel for a happy-path state", () => {
    const { container } = render(<WorkflowStepper currentState="Implementing" events={[]} />);
    expect(screen.queryByText("Revising Plan")).toBeNull();
    expect(screen.queryByText("Addressing Review")).toBeNull();
    expect(screen.queryByText("Blocked")).toBeNull();
    expect(screen.queryByText("Needs Clarification")).toBeNull();
    // No extra side-panel border box beyond the step list.
    expect(container.querySelector(".border-border-subtle")).toBeNull();
  });

  it("maps PlanRevision onto the PlanReview step (completed up to it, PlanReview itself upcoming) and shows 'Revising Plan'", () => {
    render(<WorkflowStepper currentState="PlanRevision" events={[]} />);

    expect(screen.getByText("To Do").className).toContain("text-state-done");
    expect(screen.getByText("Planning").className).toContain("text-state-done");
    // PlanReview is neither completed nor current under the PlanRevision side-mapping.
    expect(screen.getByText("Plan Review").className).toContain("text-text-muted");
    expect(screen.getByText("Awaiting Approval").className).toContain("text-text-muted");

    expect(screen.getByText("Revising Plan")).toBeDefined();
  });

  it("maps AddressingReview onto the AIReview step and shows 'Addressing Review'", () => {
    render(<WorkflowStepper currentState="AddressingReview" events={[]} />);

    expect(screen.getByText("Implementing").className).toContain("text-state-done");
    expect(screen.getByText("AI Review").className).toContain("text-text-muted");

    expect(screen.getByText("Addressing Review")).toBeDefined();
  });

  it("shows the 'Blocked' side panel with the blocked dot color for AIBlocked, with no happy-path step marked current or completed", () => {
    const { container } = render(<WorkflowStepper currentState="AIBlocked" events={[]} />);

    for (const label of Object.values(HAPPY_PATH_LABELS)) {
      expect(screen.getByText(label).className).toContain("text-text-muted");
    }
    expect(screen.getByText("Blocked")).toBeDefined();
    expect(screen.queryByText("Needs Clarification")).toBeNull();

    const dot = container.querySelector(".border-border-subtle .h-2.w-2");
    expect(dot).not.toBeNull();
    expect(dot!.className).toContain("bg-state-blocked");
    expect(dot!.className).not.toContain("bg-state-active");
  });

  it("shows the 'Needs Clarification' side panel with the active (non-blocked) dot color for HumanClarificationNeeded", () => {
    const { container } = render(
      <WorkflowStepper currentState="HumanClarificationNeeded" events={[]} />,
    );

    expect(screen.getByText("Needs Clarification")).toBeDefined();
    expect(screen.queryByText("Blocked")).toBeNull();

    const dot = container.querySelector(".border-border-subtle .h-2.w-2");
    expect(dot).not.toBeNull();
    expect(dot!.className).toContain("bg-state-active");
    expect(dot!.className).toContain("animate-pulse-dot");
  });

  it("renders no timestamp for a step with no matching event", () => {
    render(<WorkflowStepper currentState="Planning" events={[]} />);
    const planningStep = stepContainer("Planning");
    expect(planningStep.textContent).toBe("Planning");
  });

  it("renders a relative timestamp under a step when an event recorded its transition", () => {
    const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[makeEvent("Planning", fiveMinutesAgo)]}
      />,
    );

    const planningStep = stepContainer("Planning");
    expect(planningStep.textContent).toContain("5m ago");
  });

  it("uses the earliest event's timestamp when multiple events transition to the same state", () => {
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const oneMinuteAgo = new Date(Date.now() - 1 * 60 * 1000).toISOString();
    render(
      <WorkflowStepper
        currentState="Implementing"
        events={[
          makeEvent("Planning", tenMinutesAgo, "ev-first"),
          makeEvent("Planning", oneMinuteAgo, "ev-second"),
        ]}
      />,
    );

    const planningStep = stepContainer("Planning");
    expect(planningStep.textContent).toContain("10m ago");
    expect(planningStep.textContent).not.toContain("1m ago");
  });

  it("ignores events with a null payload or no 'to' field", () => {
    const events: RunEventRecord[] = [
      {
        id: "ev-null",
        runId: "run-1",
        eventType: "note",
        source: "system",
        payloadJson: null,
        createdAt: new Date().toISOString(),
      },
      {
        id: "ev-empty",
        runId: "run-1",
        eventType: "note",
        source: "system",
        payloadJson: {},
        createdAt: new Date().toISOString(),
      },
    ];

    render(<WorkflowStepper currentState="Planning" events={events} />);
    const planningStep = stepContainer("Planning");
    expect(planningStep.textContent).toBe("Planning");
  });
});
