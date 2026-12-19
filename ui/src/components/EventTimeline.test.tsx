import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord> = {}): RunEventRecord {
  return {
    id: "evt-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "human",
    payloadJson: null,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("renders 'No events yet' empty state when events array is empty", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText(/No events yet/i)).toBeDefined();
  });

  it("renders formatted event type labels", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "PLAN_CREATED" })]}
      />,
    );
    expect(screen.getByText("Plan Created")).toBeDefined();
  });

  it("renders events in reverse chronological order (most recent first)", () => {
    const events: RunEventRecord[] = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-01T00:00:01Z" }),
    ];
    render(<EventTimeline events={events} />);

    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("shows from/to transition when payload has from and to", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "RESET_TO_TODO",
            payloadJson: { from: "Failed", to: "Todo" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Failed")).toBeDefined();
    expect(screen.getByText("Todo")).toBeDefined();
  });

  it("does not show from/to row when payload lacks from/to fields", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "RUN_REQUESTED", payloadJson: null })]}
      />,
    );
    expect(screen.queryByText("Failed")).toBeNull();
  });

  it("shows feedback text for PLAN_REJECTED events with feedback payload", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Please revise the rollout step" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Please revise the rollout step")).toBeDefined();
  });

  it("does not show feedback text for non-PLAN_REJECTED events even if feedback is present", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REVISED",
            payloadJson: { feedback: "Should not show" },
          }),
        ]}
      />,
    );
    expect(screen.queryByText("Should not show")).toBeNull();
  });

  it("renders the event source text", () => {
    render(
      <EventTimeline
        events={[makeEvent({ source: "user-command" })]}
      />,
    );
    expect(screen.getByText("user-command")).toBeDefined();
  });

  it("renders an unknown event type without crashing, using fallback icon", () => {
    render(
      <EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_TYPE" })]} />,
    );
    expect(screen.getByText("Some Unknown Type")).toBeDefined();
  });

  it("renders an unrecognized event source without crashing, using the fallback source icon", () => {
    render(<EventTimeline events={[makeEvent({ source: "some-other-source" })]} />);
    expect(screen.getByText("some-other-source")).toBeDefined();
  });

  it("renders multiple events with distinct keys without duplication", () => {
    const events: RunEventRecord[] = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED" }),
      makeEvent({ id: "e2", eventType: "PLAN_APPROVED" }),
      makeEvent({ id: "e3", eventType: "PLAN_REJECTED" }),
    ];
    render(<EventTimeline events={events} />);
    expect(screen.getByText("Run Requested")).toBeDefined();
    expect(screen.getByText("Plan Approved")).toBeDefined();
    expect(screen.getByText("Plan Rejected")).toBeDefined();
  });
});
