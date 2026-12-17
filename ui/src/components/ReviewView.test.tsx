import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReviewView } from "./ReviewView.tsx";

const FULL_REVIEW = {
  overallVerdict: "changesRequested",
  summary: "Several issues found.",
  findings: [
    {
      id: "f1",
      severity: "blocker",
      file: "src/a.ts",
      lineHint: 42,
      title: "Null pointer",
      details: "Dereferences a possibly-null value.",
    },
    {
      id: "f2",
      severity: "nonsense-severity",
      affectedStepId: "step-2",
      title: "Unknown severity finding",
      details: "Falls back to the nit style.",
    },
  ],
};

describe("ReviewView – full content rendering", () => {
  it("renders 'Changes Requested' for a non-approved verdict", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("Changes Requested")).toBeDefined();
  });

  it("renders 'Approved' for an approved verdict", () => {
    render(<ReviewView review={{ ...FULL_REVIEW, overallVerdict: "approved" }} />);
    expect(screen.getByText("Approved")).toBeDefined();
  });

  it("renders the summary text", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("Several issues found.")).toBeDefined();
  });

  it("renders the findings heading with the correct count", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("Findings (2)")).toBeDefined();
  });

  it("renders each finding's severity badge and title", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("blocker")).toBeDefined();
    expect(screen.getByText("Null pointer")).toBeDefined();
  });

  it("renders file + lineHint for a finding that has them", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("src/a.ts:42")).toBeDefined();
  });

  it("renders the affectedStepId for a finding that has it instead of a file", () => {
    render(<ReviewView review={FULL_REVIEW} />);
    expect(screen.getByText("Step: step-2")).toBeDefined();
  });

  it("falls back to the nit style for an unrecognized severity", () => {
    const { container } = render(<ReviewView review={FULL_REVIEW} />);
    const badge = screen.getByText("nonsense-severity");
    expect(badge.className).toContain("severity-nit");
    expect(container.textContent).toContain("Unknown severity finding");
  });
});

describe("ReviewView – empty/missing data", () => {
  it("renders nothing when the review object is empty", () => {
    render(<ReviewView review={{}} />);
    expect(screen.queryByText(/Verdict:/)).toBeNull();
    expect(screen.queryByText(/Findings/)).toBeNull();
  });

  it("does not render the findings section when findings is an empty array", () => {
    render(<ReviewView review={{ overallVerdict: "approved", findings: [] }} />);
    expect(screen.queryByText(/Findings/)).toBeNull();
    expect(screen.getByText("Approved")).toBeDefined();
  });
});
