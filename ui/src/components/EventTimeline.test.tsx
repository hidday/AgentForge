import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function event(overrides: Partial<RunEventRecord> & { id: string }): RunEventRecord {
  return {
    runId: "run-1",
    eventType: "RUN_REQUESTED",
    source: "human",
    payloadJson: null,
    createdAt: "2024-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("EventTimeline", () => {
  it("renders the empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText("No events yet")).toBeDefined();
  });

  it("renders events newest-first", () => {
    render(
      <EventTimeline
        events={[
          event({ id: "e1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
          event({ id: "e2", eventType: "PLAN_CREATED", createdAt: "2024-01-01T00:01:00Z" }),
        ]}
      />,
    );
    const headings = screen.getAllByText(/Run Requested|Plan Created/);
    expect(headings[0]?.textContent).toBe("Plan Created");
    expect(headings[1]?.textContent).toBe("Run Requested");
  });

  it("renders a from/to transition when the payload carries both", () => {
    render(
      <EventTimeline
        events={[
          event({
            id: "e1",
            eventType: "PLAN_REVIEW_APPROVED",
            payloadJson: { from: "PlanReview", to: "AwaitingPlanApproval" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("PlanReview")).toBeDefined();
    expect(screen.getByText("AwaitingPlanApproval")).toBeDefined();
  });

  it("renders rejection feedback text only for PLAN_REJECTED events", () => {
    render(
      <EventTimeline
        events={[
          event({
            id: "e1",
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "needs more detail" },
          }),
        ]}
      />,
    );
    expect(screen.getByText("needs more detail")).toBeDefined();
  });

  it("renders the event source label", () => {
    render(
      <EventTimeline
        events={[event({ id: "e1", eventType: "RUN_REQUESTED", source: "user-command" })]}
      />,
    );
    expect(screen.getByText("user-command")).toBeDefined();
  });

  it("falls back to the Bot icon for a source that isn't 'human' or 'user-command'", () => {
    const { container } = render(
      <EventTimeline
        events={[event({ id: "e1", eventType: "RUN_REQUESTED", source: "system" })]}
      />,
    );
    expect(screen.getByText("system")).toBeDefined();
    expect(container.querySelector(".lucide-bot")).not.toBeNull();
  });

  it("formats an unmapped event type by titlecasing each underscore-separated word", () => {
    render(
      <EventTimeline events={[event({ id: "e1", eventType: "SOME_UNMAPPED_EVENT" })]}
      />,
    );
    expect(screen.getByText("Some Unmapped Event")).toBeDefined();
  });
});
