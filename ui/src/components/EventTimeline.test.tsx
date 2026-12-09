import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";

function makeEvent(overrides: Partial<Parameters<typeof EventTimeline>[0]["events"][0]> = {}) {
  return {
    id: "ev-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "human",
    payloadJson: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("shows an empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText("No events yet")).toBeTruthy();
  });

  it("renders events in reverse order (most recent first)", () => {
    const events = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED" }),
    ];
    render(<EventTimeline events={events} />);
    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("formats event types with spaces and title case", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "PLAN_REVIEW_APPROVED" })]} />);
    expect(screen.getByText("Plan Review Approved")).toBeTruthy();
  });

  it("renders a from/to transition when present in the payload", () => {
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
    expect(screen.getByText("AwaitingPlanApproval")).toBeTruthy();
    expect(screen.getByText("Implementing")).toBeTruthy();
  });

  it("renders rejection feedback text for PLAN_REJECTED events", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Needs more detail" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Needs more detail")).toBeTruthy();
  });

  it("shows the event source", () => {
    render(<EventTimeline events={[makeEvent({ source: "user-command" })]} />);
    expect(screen.getByText("user-command")).toBeTruthy();
  });

  it("renders a generic icon color for a non-terminal event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "RUN_REQUESTED" })]} />,
    );
    expect(container.querySelector(".text-accent")).toBeTruthy();
  });

  it("falls back to the default icons for an unrecognized eventType and source", () => {
    render(
      <EventTimeline
        events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT", source: "system" })]}
      />,
    );
    expect(screen.getByText("Some Unknown Event")).toBeTruthy();
    expect(screen.getByText("system")).toBeTruthy();
  });
});
