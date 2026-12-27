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
  it("renders the empty state when there are no events", () => {
    render(<EventTimeline events={[]} />);
    expect(screen.getByText("No events yet")).toBeDefined();
    expect(screen.queryByText("Events")).toBeNull();
  });

  it("renders events in reverse-chronological order (most recent first)", () => {
    const events = [
      makeEvent({ id: "ev-1", eventType: "RUN_REQUESTED", createdAt: "2024-01-01T00:00:00Z" }),
      makeEvent({ id: "ev-2", eventType: "PLAN_CREATED", createdAt: "2024-01-02T00:00:00Z" }),
    ];
    render(<EventTimeline events={events} />);

    const titles = screen.getAllByText(/Run Requested|Plan Created/).map((el) => el.textContent);
    expect(titles).toEqual(["Plan Created", "Run Requested"]);
  });

  it("formats the event type into title case with spaces", () => {
    render(
      <EventTimeline events={[makeEvent({ eventType: "EXECUTION_FINISHED" })]} />,
    );
    expect(screen.getByText("Execution Finished")).toBeDefined();
  });

  it("applies the done color for an approved/finished event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "PLAN_REVIEW_APPROVED" })]} />,
    );
    const icon = container.querySelector("svg.lucide-circle-check");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("class")).toContain("text-state-done");
  });

  it("applies the blocked color for a rejected/changes-requested event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "PLAN_REJECTED" })]} />,
    );
    const icon = container.querySelector("svg.lucide-circle-x");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("class")).toContain("text-state-blocked");
  });

  it("shows the feedback note for a PLAN_REJECTED event with feedback payload", () => {
    render(
      <EventTimeline
        events={[
          makeEvent({
            eventType: "PLAN_REJECTED",
            payloadJson: { feedback: "Needs more detail on rollback." },
          }),
        ]}
      />,
    );
    expect(screen.getByText("Needs more detail on rollback.")).toBeDefined();
  });

  it("shows the from -> to state transition when present in the payload", () => {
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

  it("shows the human source icon and label for a human-sourced event", () => {
    render(
      <EventTimeline events={[makeEvent({ source: "human" })]} />,
    );
    expect(screen.getByText("human")).toBeDefined();
  });

  it("shows the given source label for a non-human source", () => {
    render(
      <EventTimeline events={[makeEvent({ source: "agent" })]} />,
    );
    expect(screen.getByText("agent")).toBeDefined();
  });

  it("renders a title attribute with the full formatted timestamp", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ createdAt: "2024-03-15T10:30:00Z" })]} />,
    );
    const timeEl = container.querySelector("[title]");
    expect(timeEl).not.toBeNull();
    expect(timeEl?.getAttribute("title")).toContain("Mar");
  });

  it("applies the default accent color and Zap icon fallback for an unmapped event type", () => {
    const { container } = render(
      <EventTimeline events={[makeEvent({ eventType: "SOME_UNKNOWN_EVENT" })]} />,
    );
    const icon = container.querySelector("svg.lucide-zap");
    expect(icon).not.toBeNull();
    expect(icon?.getAttribute("class")).toContain("text-accent");
  });
});
