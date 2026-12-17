import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord> & { id: string }): RunEventRecord {
  return {
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "system",
    payloadJson: null,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("renders 'No events yet' for an empty timeline", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText(/No events yet/i)).toBeDefined();
    expect(screen.queryByText("Events")).toBeNull();
  });

  it("renders multiple events in reverse-chronological order (most recent first)", () => {
    const events: RunEventRecord[] = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:01Z" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-01T00:00:02Z" }),
      makeEvent({ id: "e3", eventType: "PLAN_APPROVED", createdAt: "2024-01-01T00:00:03Z" }),
    ];
    render(<EventTimeline events={events} />);

    const labels = screen.getAllByText(/Requested|Created|Approved/);
    expect(labels.map((el) => el.textContent)).toEqual([
      "Plan Approved",
      "Plan Created",
      "Run Requested",
    ]);
  });

  it("formats the event type by splitting on underscores and title-casing words", () => {
    render(
      <EventTimeline
        events={[makeEvent({ id: "e1", eventType: "NEEDS_HUMAN_CLARIFICATION" })]}
      />,
    );

    expect(screen.getByText("Needs Human Clarification")).toBeDefined();
  });

  it("shows the from/to transition when present in the payload", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            id: "e1",
            eventType: "RESET_TO_TODO",
            payloadJson: { from: "AIBlocked", to: "Todo" },
          }),
        ]}
      />,
    );

    expect(screen.getByText("AIBlocked")).toBeDefined();
    expect(screen.getByText("Todo")).toBeDefined();
  });

  it("shows rejection feedback only for PLAN_REJECTED events with feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            id: "e1",
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Needs more detail on rollout" },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Needs more detail on rollout")).toBeDefined();
  });

  it("does not show feedback text for non-PLAN_REJECTED events even if payload has feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            id: "e1",
            eventType: "PLAN_REVIEW_CHANGES_REQUESTED",
            payloadJson: { feedback: "Should not render" },
          }),
        ]}
      />,
    );

    expect(screen.queryByText("Should not render")).toBeNull();
  });

  it("renders the event source for human and non-human sources", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ id: "e1", eventType: "HUMAN_APPROVED", source: "human" }),
          makeEvent({ id: "e2", eventType: "EXECUTION_STARTED", source: "ai-agent" }),
        ]}
      />,
    );

    expect(screen.getByText("human")).toBeDefined();
    expect(screen.getByText("ai-agent")).toBeDefined();
  });

  it("falls back to a default icon treatment for an unrecognized event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ id: "e1", eventType: "SOME_UNKNOWN_EVENT" })]} />,
    );

    expect(screen.getByText("Some Unknown Event")).toBeDefined();
    // Still renders exactly one event row despite the unknown type.
    expect(container.querySelectorAll(".group").length).toBe(1);
  });
});
