import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord>): RunEventRecord {
  return {
    id: "ev-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "human",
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

  it("renders events in reverse (most recent first)", () => {
    const events = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-02T00:00:00Z" }),
    ];
    render(<EventTimeline events={events} />);
    const headings = screen.getAllByText(/Run Requested|Plan Created/);
    expect(headings[0].textContent).toBe("Plan Created");
    expect(headings[1].textContent).toBe("Run Requested");
  });

  it("formats event type by replacing underscores and title-casing", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "PLAN_REVIEW_APPROVED" })]} />);
    expect(screen.getByText("Plan Review Approved")).toBeDefined();
  });

  it("shows from/to transition when payload has both", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "RESET_TO_TODO",
            payloadJson: { from: "AIBlocked", to: "Todo" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("AIBlocked")).toBeDefined();
    expect(screen.getByText("Todo")).toBeDefined();
  });

  it("shows rejection feedback text only for PLAN_REJECTED events with feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Please reconsider step 3" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Please reconsider step 3")).toBeDefined();
  });

  it("does not show feedback text for other event types even if payload has feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_CREATED",
            payloadJson: { feedback: "should not show" },
          }),
        ]}
      />,
    );
    expect(screen.queryByText("should not show")).toBeNull();
  });

  it("shows the event source label", () => {
    render(<EventTimeline events={[makeEvent({ source: "user-command" })]} />);
    expect(screen.getByText("user-command")).toBeDefined();
  });

  it("falls back to the Zap icon mapping and Bot source icon for unknown types/sources", () => {
    const { container } = render(
      <EventTimeline
        events={[makeEvent({ eventType: "SOME_UNMAPPED_EVENT", source: "agent" })]}
      />,
    );
    expect(screen.getByText("Some Unmapped Event")).toBeDefined();
    expect(screen.getByText("agent")).toBeDefined();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("applies done styling for APPROVED-containing and FINISHED event types", () => {
    const { container: c1 } = render(
      <EventTimeline events={[makeEvent({ eventType: "PLAN_APPROVED" })]} />,
    );
    expect(c1.querySelector(".text-state-done")).not.toBeNull();

    const { container: c2 } = render(
      <EventTimeline events={[makeEvent({ eventType: "EXECUTION_FINISHED" })]} />,
    );
    expect(c2.querySelector(".text-state-done")).not.toBeNull();

    const { container: c3 } = render(
      <EventTimeline events={[makeEvent({ eventType: "REMEDIATION_FINISHED" })]} />,
    );
    expect(c3.querySelector(".text-state-done")).not.toBeNull();
  });

  it("applies blocked styling for REJECTED, CHANGES_REQUESTED and BLOCKED event types", () => {
    const { container: c1 } = render(
      <EventTimeline events={[makeEvent({ eventType: "PLAN_REJECTED" })]} />,
    );
    expect(c1.querySelector(".text-state-blocked")).not.toBeNull();

    const { container: c2 } = render(
      <EventTimeline events={[makeEvent({ eventType: "REVIEW_CHANGES_REQUESTED" })]} />,
    );
    expect(c2.querySelector(".text-state-blocked")).not.toBeNull();

    const { container: c3 } = render(
      <EventTimeline events={[makeEvent({ eventType: "BLOCKED" })]} />,
    );
    expect(c3.querySelector(".text-state-blocked")).not.toBeNull();
  });
});
