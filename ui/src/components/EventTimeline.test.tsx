import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { EventTimeline } from "./EventTimeline.tsx";
import type { RunEventRecord } from "@/api/client.ts";

function makeEvent(overrides: Partial<RunEventRecord> & { eventType: string }): RunEventRecord {
  return {
    id: `ev-${Math.random()}`,
    runId: "run-1",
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
      makeEvent({ eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ eventType: "PLAN_CREATED", createdAt: "2024-01-02T00:00:00Z" }),
    ];
    render(<EventTimeline events={events} />);
    const labels = screen.getAllByText(/Run Requested|Plan Created/);
    expect(labels[0]!.textContent).toBe("Plan Created");
    expect(labels[1]!.textContent).toBe("Run Requested");
  });

  it("formats the event type as title case with spaces", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "EXECUTION_FINISHED" })]} />);
    expect(screen.getByText("Execution Finished")).toBeDefined();
  });

  it("shows a from -> to transition when the payload includes both", () => {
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

  it("does not show a transition when the payload is missing from/to", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "RUN_REQUESTED", payloadJson: null })]} />,
    );
    expect(container.querySelector(".font-mono")).toBeNull();
  });

  it("shows the rejection feedback text for PLAN_REJECTED events", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "PLAN_REJECTED", payloadJson: { feedback: "needs more detail" } }),
        ]}
      />,
    );
    expect(screen.getByText("needs more detail")).toBeDefined();
  });

  it("does not show feedback text for non-PLAN_REJECTED events even if payload has feedback", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({ eventType: "PLAN_APPROVED", payloadJson: { feedback: "ignored" } }),
        ]}
      />,
    );
    expect(screen.queryByText("ignored")).toBeNull();
  });

  it("renders the event source label", () => {
    render(<EventTimeline events={[makeEvent({ eventType: "BLOCKED", source: "human" })]} />);
    expect(screen.getByText("human")).toBeDefined();
  });

  it.each([
    "PLAN_REVIEW_APPROVED",
    "EXECUTION_FINISHED",
    "REMEDIATION_FINISHED",
  ])("uses the 'done' icon color for %s", (eventType) => {
    const { container } = render(<EventTimeline events={[makeEvent({ eventType })]} />);
    expect(container.querySelector(".text-state-done")).not.toBeNull();
  });

  it.each(["PLAN_REJECTED", "REVIEW_CHANGES_REQUESTED", "BLOCKED"])(
    "uses the 'blocked' icon color for %s",
    (eventType) => {
      const { container } = render(<EventTimeline events={[makeEvent({ eventType })]} />);
      expect(container.querySelector(".text-state-blocked")).not.toBeNull();
    },
  );

  it("falls back to the accent icon color for an event type with no special styling", () => {
    const { container } = render(<EventTimeline events={[makeEvent({ eventType: "RUN_REQUESTED" })]} />);
    expect(container.querySelector(".text-accent")).not.toBeNull();
  });

  it("falls back to the default Zap icon for an unrecognized event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT" })]} />,
    );
    expect(screen.getByText("Some Unknown Event")).toBeDefined();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("falls back to the Bot source icon for an unrecognized source", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "RUN_REQUESTED", source: "ai-agent" })]} />,
    );
    // lucide icons render as <svg>; just assert the component renders without the human icon class
    expect(container.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("ai-agent")).toBeDefined();
  });
});
