import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord>): RunEventRecord {
  return {
    id: "ev-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "system",
    payloadJson: null,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("shows an empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText("No events yet")).toBeDefined();
  });

  it("renders events newest first", () => {
    const events = [
      makeEvent({ id: "first", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ id: "second", eventType: "PLAN_CREATED", createdAt: "2024-01-02T00:00:00Z" }),
    ];
    render(<EventTimeline events={events} />);
    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("formats the event type into title case with spaces", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "NEEDS_HUMAN_CLARIFICATION" })]} />);
    expect(screen.getByText("Needs Human Clarification")).toBeDefined();
  });

  it("shows a from->to transition when present in the payload", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_APPROVED",
            payloadJson: { from: "AwaitingPlanApproval", to: "Implementing" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("AwaitingPlanApproval")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("does not render a transition row when from/to are absent", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "RUN_REQUESTED", payloadJson: {} })]} />,
    );
    expect(container.querySelector("svg.lucide-arrow-right")).toBeNull();
  });

  it("shows rejection feedback text for a PLAN_REJECTED event", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "PLAN_REJECTED", payloadJson: { feedback: "needs more detail" } }),
        ]}
      />,
    );
    expect(screen.getByText("needs more detail")).toBeDefined();
  });

  it("does not show feedback text for PLAN_REJECTED without feedback in the payload", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "PLAN_REJECTED", payloadJson: {} })]} />);
    expect(screen.queryByText("needs more detail")).toBeNull();
  });

  it("renders the human source icon for a human-sourced event", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ source: "human" })]} />,
    );
    expect(screen.getByText("human")).toBeDefined();
    expect(container.querySelector("svg.lucide-user")).not.toBeNull();
  });

  it("renders the bot source icon for an unrecognised source", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ source: "agent-runtime" })]} />,
    );
    expect(container.querySelector("svg.lucide-bot")).not.toBeNull();
  });

  it("uses the default Zap icon for an unrecognised event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT" })]} />,
    );
    expect(container.querySelector("svg.lucide-zap")).not.toBeNull();
  });

  it("colors APPROVED/FINISHED events as done-styled", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "REVIEW_APPROVED" })]} />,
    );
    expect(container.querySelector("svg.text-state-done")).not.toBeNull();
  });

  it("colors REJECTED/CHANGES_REQUESTED/BLOCKED events as blocked-styled", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "BLOCKED" })]} />,
    );
    expect(container.querySelector("svg.text-state-blocked")).not.toBeNull();
  });

  it("renders a timestamp with a full-formatted title attribute", () => {
    render(<EventTimeline events={[makeEvent({})]} />);
    const timeEl = screen.getByTitle(/\w+ \d{1,2}/);
    expect(timeEl).toBeDefined();
  });
});
