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

  it("renders events in reverse-chronological order (most recent first)", () => {
    const events = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-01T00:01:00Z" }),
    ];
    render(<EventTimeline events={events} />);
    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("formats the event type into title case with spaces", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "PLAN_REVIEW_APPROVED" })]} />);
    expect(screen.getByText("Plan Review Approved")).toBeDefined();
  });

  it("shows the from -> to state transition when present in the payload", () => {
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

  it("shows rejection feedback text only for PLAN_REJECTED events that have it", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "PLAN_REJECTED", payloadJson: { feedback: "needs more detail" } }),
        ]}
      />,
    );
    expect(screen.getByText("needs more detail")).toBeDefined();
  });

  it("does not render feedback text for a non-PLAN_REJECTED event even if payload has it", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "PLAN_CREATED", payloadJson: { feedback: "should not show" } }),
        ]}
      />,
    );
    expect(screen.queryByText("should not show")).toBeNull();
  });

  it("renders the event source label", () => {
    render(<EventTimeline events={[makeEvent({ source: "human" })]} />);
    expect(screen.getByText("human")).toBeDefined();
  });
});
