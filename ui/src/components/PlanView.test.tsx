import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PlanView } from "./PlanView.tsx";

const FULL_PLAN = {
  planVersion: 3,
  confidence: 0.85,
  summary: "This is the **plan** summary.",
  requirementsTraceability: "Covers REQ-1 and REQ-2.",
  steps: [
    { id: "s1", title: "Step one", description: "Do the first thing." },
    { id: "s2", title: "Step two", description: "Do the second thing." },
  ],
  assumptions: ["Assumption A", "Assumption B"],
  risks: ["Risk A"],
  openQuestions: [
    { id: "q1", question: "Should we do X?", requiredForExecution: true },
    { id: "q2", question: "Should we do Y?", requiredForExecution: false },
  ],
};

describe("PlanView – full content rendering", () => {
  it("renders the plan version", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("renders the confidence percentage", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("85%")).toBeDefined();
  });

  it("renders the summary through Markdown", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("plan", { exact: false })).toBeDefined();
  });

  it("renders the requirements traceability section", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("Requirements Traceability")).toBeDefined();
    expect(screen.getByText(/Covers REQ-1 and REQ-2/)).toBeDefined();
  });

  it("renders each step, numbered, with title and description", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("1.")).toBeDefined();
    expect(screen.getByText("2.")).toBeDefined();
    expect(screen.getByText("Step one")).toBeDefined();
    expect(screen.getByText("Step two")).toBeDefined();
    expect(screen.getByText("Do the first thing.")).toBeDefined();
  });

  it("renders the assumptions list", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("Assumptions")).toBeDefined();
    expect(screen.getByText("Assumption A")).toBeDefined();
    expect(screen.getByText("Assumption B")).toBeDefined();
  });

  it("renders the risks list", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("Risks")).toBeDefined();
    expect(screen.getByText("Risk A")).toBeDefined();
  });

  it("renders open questions and flags the one required for execution", () => {
    render(<PlanView plan={FULL_PLAN} />);
    expect(screen.getByText("Open Questions")).toBeDefined();
    expect(screen.getByText("Should we do X?")).toBeDefined();
    expect(screen.getByText("Should we do Y?")).toBeDefined();
    expect(screen.getAllByText("blocks execution")).toHaveLength(1);
  });
});

describe("PlanView – confidence bar color thresholds", () => {
  function barClassFor(confidence: number) {
    const { container } = render(
      <PlanView plan={{ ...FULL_PLAN, confidence }} />,
    );
    return container.querySelector(".h-full.rounded-full")!.className;
  }

  it("uses the 'done' color at confidence >= 0.7", () => {
    expect(barClassFor(0.7)).toContain("bg-state-done");
  });

  it("uses the 'waiting' color for 0.4 <= confidence < 0.7", () => {
    expect(barClassFor(0.4)).toContain("bg-state-waiting");
    expect(barClassFor(0.69)).toContain("bg-state-waiting");
  });

  it("uses the 'blocked' color for confidence < 0.4", () => {
    expect(barClassFor(0.39)).toContain("bg-state-blocked");
    expect(barClassFor(0)).toContain("bg-state-blocked");
  });
});

describe("PlanView – empty/missing data", () => {
  it("renders nothing section-wise for an empty plan object", () => {
    render(<PlanView plan={{}} />);
    expect(screen.queryByText("Assumptions")).toBeNull();
    expect(screen.queryByText("Risks")).toBeNull();
    expect(screen.queryByText("Open Questions")).toBeNull();
    expect(screen.queryByText("Requirements Traceability")).toBeNull();
  });

  it("omits the version badge when planVersion is absent", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.textContent).not.toContain("v undefined");
    expect(screen.queryByText(/^v\d/)).toBeNull();
  });

  it("omits the confidence bar when confidence is absent", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelector(".h-full.rounded-full")).toBeNull();
  });

  it("does not render a summary block when summary is absent", () => {
    const { container } = render(<PlanView plan={{}} />);
    expect(container.querySelector(".leading-relaxed")).toBeNull();
  });
});
