import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord> = {}): RunEventRecord {
  return {
    id: "evt-1",
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "orchestrator",
    payloadJson: null,
    createdAt: new Date("2026-01-01T00:00:00Z").toISOString(),
    ...overrides,
  } as RunEventRecord;
}

describe("EventTimeline", () => {
  it("shows an empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);

    expect(screen.getByText("No events yet")).toBeDefined();
  });

  it("renders events newest-first with a humanized event type label", () => {
    const events = [
      makeEvent({ id: "evt-1", eventType: "RUN_REQUESTED" }),
      makeEvent({ id: "evt-2", eventType: "PLAN_CREATED" }),
    ];

    render(<EventTimeline events={events} />);

    const labels = screen.getAllByText(/Plan Created|Run Requested/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("shows a from/to transition line when the payload carries state transition data", () => {
    const events = [
      makeEvent({
        eventType: "PLAN_APPROVED",
        payloadJson: { from: "AwaitingPlanApproval", to: "Implementing" },
      }),
    ];

    render(<EventTimeline events={events} />);

    expect(screen.getByText("AwaitingPlanApproval")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("shows the rejection feedback only for PLAN_REJECTED events that carry it", () => {
    const events = [
      makeEvent({ eventType: "PLAN_REJECTED", payloadJson: { feedback: "needs OAuth2 support" } }),
    ];

    render(<EventTimeline events={events} />);

    expect(screen.getByText("needs OAuth2 support")).toBeDefined();
  });

  it("does not render a feedback line for a non-PLAN_REJECTED event even if payload has a feedback-shaped field", () => {
    const events = [makeEvent({ eventType: "PLAN_CREATED", payloadJson: { feedback: "ignored" } })];

    render(<EventTimeline events={events} />);

    expect(screen.queryByText("ignored")).toBeNull();
  });

  it("renders the event source for each event", () => {
    const events = [makeEvent({ source: "human" })];

    render(<EventTimeline events={events} />);

    expect(screen.getByText("human")).toBeDefined();
  });
});
