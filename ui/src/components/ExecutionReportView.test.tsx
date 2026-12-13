import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// Mock Markdown so we can assert on the raw content passed to it, as in ChatPanel.test.tsx
vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

import { ExecutionReportView } from "./ExecutionReportView.tsx";

describe("ExecutionReportView", () => {
  it("renders the execution version, defaulting to 1 when absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("renders the given execution version", () => {
    render(<ExecutionReportView report={{ executionVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("does not render a score bar or rationale when score is absent", () => {
    render(<ExecutionReportView report={{ scoreRationale: "N/A" }} />);
    expect(screen.queryByText(/Score:/)).toBeNull();
    expect(screen.queryByText("N/A")).toBeNull();
  });

  it("renders score percentage and rationale when score is present", () => {
    render(
      <ExecutionReportView
        report={{ score: 0.85, scoreRationale: "Clean implementation" }}
      />,
    );
    expect(screen.getByText("Score: 85%")).toBeDefined();
    expect(screen.getByText("Clean implementation")).toBeDefined();
  });

  it("does not render rationale text when score is present but rationale is missing", () => {
    render(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(screen.getByText("Score: 50%")).toBeDefined();
  });

  it("renders summary through the Markdown component", () => {
    render(<ExecutionReportView report={{ summary: "## Summary\nDid the thing" }} />);
    const markdownEls = screen.getAllByTestId("markdown-content");
    expect(markdownEls.some((el) => el.textContent === "## Summary\nDid the thing")).toBe(
      true,
    );
  });

  it("does not render a summary block when summary is absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryAllByTestId("markdown-content").length).toBe(0);
  });

  it("renders checks with pass, fail, and other statuses", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "0 issues" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skipped", details: "not run" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("0 issues")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("not run")).toBeDefined();
  });

  it("does not render the Checks section when checks is null/absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText("Checks")).toBeNull();
  });

  it("renders the files changed list with a count", () => {
    render(
      <ExecutionReportView
        report={{ filesChanged: ["src/a.ts", "src/b.ts"] }}
      />,
    );
    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("does not render the Files Changed section when filesChanged is empty", () => {
    render(<ExecutionReportView report={{ filesChanged: [] }} />);
    expect(screen.queryByText(/Files Changed/)).toBeNull();
  });

  it("renders notes as a list through Markdown", () => {
    render(
      <ExecutionReportView
        report={{ notes: ["First note", "Second note"] }}
      />,
    );
    expect(screen.getByText("Notes")).toBeDefined();
    const markdownEls = screen.getAllByTestId("markdown-content");
    const texts = markdownEls.map((el) => el.textContent);
    expect(texts).toContain("First note");
    expect(texts).toContain("Second note");
  });

  it("does not render the Notes section when notes is empty", () => {
    render(<ExecutionReportView report={{ notes: [] }} />);
    expect(screen.queryByText("Notes")).toBeNull();
  });

  it("renders 'Created' when prDraftCreated is true", () => {
    render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText(/PR Draft:/)).toBeDefined();
    expect(screen.getByText(/Created/)).toBeDefined();
  });

  it("renders 'Not created' when prDraftCreated is false", () => {
    render(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/Not created/)).toBeDefined();
  });

  it("does not render the PR draft line when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft:/)).toBeNull();
  });

  it("renders a fully populated report hitting every section", () => {
    render(
      <ExecutionReportView
        report={{
          executionVersion: 2,
          score: 0.95,
          scoreRationale: "All checks passed cleanly",
          summary: "Implemented the feature end to end.",
          checks: { lint: { status: "pass", details: "clean" } },
          filesChanged: ["src/feature.ts"],
          notes: ["Remember to update docs"],
          prDraftCreated: true,
        }}
      />,
    );
    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("Score: 95%")).toBeDefined();
    expect(screen.getByText("All checks passed cleanly")).toBeDefined();
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("Files Changed (1)")).toBeDefined();
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText(/Created/)).toBeDefined();
  });

  it("applies the low-score color class when score is below 0.4", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.1 }} />);
    expect(container.querySelector(".bg-state-blocked")).not.toBeNull();
  });

  it("applies the mid-score color class when score is between 0.4 and 0.7", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.5 }} />);
    expect(container.querySelector(".bg-state-waiting")).not.toBeNull();
  });

  it("applies the high-score color class when score is 0.7 or above", () => {
    const { container } = render(<ExecutionReportView report={{ score: 0.9 }} />);
    expect(container.querySelector(".bg-state-done")).not.toBeNull();
  });
});
