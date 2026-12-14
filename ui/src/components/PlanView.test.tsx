import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => <div data-testid="markdown">{children}</div>,
}));

import { PlanView } from "./PlanView.tsx";

describe("PlanView", () => {
  it("renders none of the optional sections when the plan payload is empty", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(screen.queryByText("Steps")).toBeNull();
    expect(screen.queryByText("Assumptions")).toBeNull();
    expect(screen.queryByText("Risks")).toBeNull();
    expect(screen.queryByText("Open Questions")).toBeNull();
    expect(container.querySelector(".font-mono.text-text-muted")).toBeNull();
  });

  it("renders the plan version badge and confidence bar/percentage when provided", () => {
    render(<PlanView plan={{ planVersion: 3, confidence: 0.82 }} />);
    expect(screen.getByText("v3")).toBeTruthy();
    expect(screen.getByText("82%")).toBeTruthy();
  });

  it("colors the confidence bar red below 0.4, amber between 0.4 and 0.7, and green at/above 0.7", () => {
    const low = render(<PlanView plan={{ confidence: 0.1 }} />);
    expect(low.container.querySelector(".bg-state-blocked")).toBeTruthy();
    low.unmount();

    const mid = render(<PlanView plan={{ confidence: 0.5 }} />);
    expect(mid.container.querySelector(".bg-state-waiting")).toBeTruthy();
    mid.unmount();

    const high = render(<PlanView plan={{ confidence: 0.9 }} />);
    expect(high.container.querySelector(".bg-state-done")).toBeTruthy();
  });

  it("renders the summary and requirements traceability via Markdown", () => {
    render(
      <PlanView
        plan={{ summary: "Do the thing", requirementsTraceability: "Covers REQ-1 and REQ-2" }}
      />,
    );
    expect(screen.getByText("Do the thing")).toBeTruthy();
    expect(screen.getByText("Requirements Traceability")).toBeTruthy();
    expect(screen.getByText("Covers REQ-1 and REQ-2")).toBeTruthy();
  });

  it("renders numbered steps with title and description", () => {
    render(
      <PlanView
        plan={{
          steps: [
            { id: "s1", title: "Set up schema", description: "Create tables" },
            { id: "s2", title: "Wire routes", description: "Add handlers" },
          ],
        }}
      />,
    );
    expect(screen.getByText("Steps")).toBeTruthy();
    expect(screen.getByText("1.")).toBeTruthy();
    expect(screen.getByText("2.")).toBeTruthy();
    expect(screen.getByText("Set up schema")).toBeTruthy();
    expect(screen.getByText("Wire routes")).toBeTruthy();
  });

  it("renders assumptions and risks lists", () => {
    render(
      <PlanView
        plan={{
          assumptions: ["API is stable"],
          risks: ["Migration could lock the table"],
        }}
      />,
    );
    expect(screen.getByText("Assumptions")).toBeTruthy();
    expect(screen.getByText("API is stable")).toBeTruthy();
    expect(screen.getByText("Risks")).toBeTruthy();
    expect(screen.getByText("Migration could lock the table")).toBeTruthy();
  });

  it("marks open questions required for execution and leaves optional ones unmarked", () => {
    render(
      <PlanView
        plan={{
          openQuestions: [
            { id: "q1", question: "Which runtime?", requiredForExecution: true },
            { id: "q2", question: "Naming preference?", requiredForExecution: false },
          ],
        }}
      />,
    );
    expect(screen.getByText("Open Questions")).toBeTruthy();
    expect(screen.getByText("Which runtime?")).toBeTruthy();
    expect(screen.getByText("blocks execution")).toBeTruthy();
    expect(screen.getByText("Naming preference?")).toBeTruthy();
    // Only one of the two questions should carry the "blocks execution" marker.
    expect(screen.getAllByText("blocks execution")).toHaveLength(1);
  });
});
