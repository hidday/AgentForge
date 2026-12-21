import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord> = {}): RunEventRecord {
  return {
    id: "e1",
    runId: "r1",
    eventType: "PLAN_CREATED",
    source: "ai",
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

  it("renders events in reverse-chronological order", () => {
    const events = [
      makeEvent({ id: "e1", eventType: "RUN_REQUESTED" }),
      makeEvent({ id: "e2", eventType: "PLAN_CREATED" }),
    ];
    render(<EventTimeline events={events} />);
    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0].textContent).toBe("Plan Created");
    expect(labels[1].textContent).toBe("Run Requested");
  });

  it("formats the event type by splitting on underscores and title-casing", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "EXECUTION_FINISHED" })]} />);
    expect(screen.getByText("Execution Finished")).toBeDefined();
  });

  it("shows a from/to transition when the payload has both fields", () => {
    const events = [
      makeEvent({
        eventType: "PLAN_REVIEW_CHANGES_REQUESTED",
        payloadJson: { from: "PlanReview", to: "PlanRevision" },
      }),
    ];
    render(<EventTimeline events={events} />);
    expect(screen.getByText("PlanReview")).toBeDefined();
    expect(screen.getByText("PlanRevision")).toBeDefined();
  });

  it("shows rejection feedback text for PLAN_REJECTED events", () => {
    const events = [
      makeEvent({ eventType: "PLAN_REJECTED", payloadJson: { feedback: "too risky" } }),
    ];
    render(<EventTimeline events={events} />);
    expect(screen.getByText("too risky")).toBeDefined();
  });

  it("does not show a from/to row when payload lacks those fields", () => {
    const events = [makeEvent({ payloadJson: { feedback: "x" } })];
    render(<EventTimeline events={events} />);
    expect(screen.queryByText("x")).toBeNull();
  });

  it("renders the event source", () => {
    render(<EventTimeline events={[makeEvent({ source: "human" })]} />);
    expect(screen.getByText("human")).toBeDefined();
  });

  it("renders a relative timestamp for each event", () => {
    render(<EventTimeline events={[makeEvent()]} />);
    // "d ago" or similar — just confirm some time text rendered.
    const container = screen.getByText("Plan Created").closest("div")!.parentElement!;
    expect(container.textContent).toMatch(/ago|just now/);
  });
});
