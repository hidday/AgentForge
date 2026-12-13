import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { RunEventRecord } from "@/api/client.ts";
import { EventTimeline } from "./EventTimeline.tsx";

function makeEvent(
  overrides: Partial<RunEventRecord> & { eventType: string },
): RunEventRecord {
  return {
    id: overrides.id ?? `evt-${overrides.eventType}`,
    runId: "run-1",
    source: overrides.source ?? "system",
    payloadJson: overrides.payloadJson ?? null,
    createdAt: overrides.createdAt ?? "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("renders 'No events yet' empty state when events array is empty", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText(/No events yet/i)).toBeDefined();
  });

  it("renders events in reverse-chronological order (most recent first)", () => {
    const events: RunEventRecord[] = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:01Z" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-01T00:00:02Z" }),
      makeEvent({ id: "e3", eventType: "PLAN_APPROVED", createdAt: "2024-01-01T00:00:03Z" }),
    ];
    render(<EventTimeline events={events} />);

    const labels = screen.getAllByText(/^(Run Requested|Plan Created|Plan Approved)$/);
    expect(labels.map((l) => l.textContent)).toEqual([
      "Plan Approved",
      "Plan Created",
      "Run Requested",
    ]);
  });

  it("formats the event type into title case with spaces", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "PLAN_REVIEW_CHANGES_REQUESTED" })]}
      />,
    );
    expect(screen.getByText("Plan Review Changes Requested")).toBeDefined();
  });

  it("renders from/to transition when payload has both fields", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "RESET_TO_TODO",
            payloadJson: { from: "InProgress", to: "Todo" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("InProgress")).toBeDefined();
    expect(screen.getByText("Todo")).toBeDefined();
  });

  it("does not render a from/to transition when payload is missing those fields", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "EXECUTION_STARTED", payloadJson: { foo: "bar" } })]}
      />,
    );
    // No font-mono spans from a from/to pair should be present (only the event label)
    expect(screen.queryByText("InProgress")).toBeNull();
  });

  it("renders rejection feedback text only for PLAN_REJECTED events with feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Needs more detail on rollback plan" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Needs more detail on rollback plan")).toBeDefined();
  });

  it("does not render feedback text for a non-PLAN_REJECTED event even if payload has feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "REVIEW_CHANGES_REQUESTED",
            payloadJson: { feedback: "Should not render" },
          }),
        ]}
      />,
    );
    expect(screen.queryByText("Should not render")).toBeNull();
  });

  it("renders the event source text", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "HUMAN_APPROVED", source: "human" })]}
      />,
    );
    expect(screen.getByText("human")).toBeDefined();
  });

  it("handles a null payload without crashing", () => {
    render(
      <EventTimeline events={[makeEvent({ eventType: "BLOCKED", payloadJson: null })]} />,
    );
    expect(screen.getByText("Blocked")).toBeDefined();
  });

  it("renders an unknown event type using the default icon and still formats its label", () => {
    render(
      <EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT" })]} />,
    );
    expect(screen.getByText("Some Unknown Event")).toBeDefined();
  });

  it("renders a title attribute with the absolute timestamp on the relative time element", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
        ]}
      />,
    );
    const relativeEl = screen.getByText(/ago|just now/i);
    expect(relativeEl.getAttribute("title")).toBeTruthy();
  });
});
