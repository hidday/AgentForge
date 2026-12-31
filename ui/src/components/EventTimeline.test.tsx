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
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("shows an empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText("No events yet")).toBeDefined();
  });

  it("renders the humanized event type", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "PLAN_CREATED" })]} />);
    expect(screen.getByText("Plan Created")).toBeDefined();
  });

  it("renders newest events first", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ id: "ev-1", eventType: "RUN_REQUESTED" }),
          makeEvent({ id: "ev-2", eventType: "PLAN_CREATED" }),
        ]}
      />,
    );

    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0]!.textContent).toBe("Plan Created");
    expect(labels[1]!.textContent).toBe("Run Requested");
  });

  it("shows a from -> to transition when present in the payload", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_APPROVED",
            payloadJson: { from: "PlanReview", to: "Implementing" },
          }),
        ]}
      />,
    );

    expect(screen.getByText("PlanReview")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("does not render a transition row when payload has no from/to", () => {
    render(<EventTimeline events={[makeEvent({ payloadJson: {} })]} />);
    expect(screen.queryByText("PlanReview")).toBeNull();
  });

  it("shows rejection feedback for a PLAN_REJECTED event", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Needs more detail on rollback" },
          }),
        ]}
      />,
    );

    expect(screen.getByText("Needs more detail on rollback")).toBeDefined();
  });

  it("does not show feedback text for non-PLAN_REJECTED events even if present", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_APPROVED",
            payloadJson: { feedback: "should not show" },
          }),
        ]}
      />,
    );

    expect(screen.queryByText("should not show")).toBeNull();
  });

  it("shows the event source", () => {
    render(<EventTimeline events={[makeEvent({ source: "human" })]} />);
    expect(screen.getByText("human")).toBeDefined();
  });

  it("falls back to the default icon for an unrecognized event type", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT" })]} />);
    expect(screen.getByText("Some Unknown Event")).toBeDefined();
  });

  it("gracefully handles a null payload", () => {
    expect(() =>
      render(<EventTimeline events={[makeEvent({ payloadJson: null })]} />),
    ).not.toThrow();
  });
});
