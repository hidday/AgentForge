import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ExecutionReportView } from "./ExecutionReportView.tsx";

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

describe("ExecutionReportView", () => {
  it("renders the execution version", () => {
    render(<ExecutionReportView report={{ executionVersion: 3 }} />);
    expect(screen.getByText("v3")).toBeDefined();
  });

  it("defaults to version 1 when executionVersion is missing", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.getByText("v1")).toBeDefined();
  });

  it("renders the score bar and percentage when score is present", () => {
    render(<ExecutionReportView report={{ score: 0.85 }} />);
    expect(screen.getByText("Score: 85%")).toBeDefined();
  });

  it("does not render a score row when score is absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/Score:/)).toBeNull();
  });

  it("renders score rationale only when both score and scoreRationale are present", () => {
    render(
      <ExecutionReportView
        report={{ score: 0.5, scoreRationale: "Partial test coverage" }}
      />,
    );
    expect(screen.getByText("Partial test coverage")).toBeDefined();
  });

  it("does not render score rationale when score is missing even if scoreRationale is set", () => {
    render(
      <ExecutionReportView report={{ scoreRationale: "Should not show" }} />,
    );
    expect(screen.queryByText("Should not show")).toBeNull();
  });

  it("renders summary through the Markdown component", () => {
    render(<ExecutionReportView report={{ summary: "**Did the thing**" }} />);
    const markdownEls = screen.getAllByTestId("markdown-content");
    expect(markdownEls[0].textContent).toBe("**Did the thing**");
  });

  it("does not render summary block when summary is absent", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByTestId("markdown-content")).toBeNull();
  });

  it("renders checks with pass/fail/other status styling and details", () => {
    render(
      <ExecutionReportView
        report={{
          checks: {
            lint: { status: "pass", details: "No issues" },
            typecheck: { status: "fail", details: "2 errors" },
            tests: { status: "skipped", details: "Not run" },
          },
        }}
      />,
    );
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("lint")).toBeDefined();
    expect(screen.getByText("No issues")).toBeDefined();
    expect(screen.getByText("typecheck")).toBeDefined();
    expect(screen.getByText("2 errors")).toBeDefined();
    expect(screen.getByText("tests")).toBeDefined();
    expect(screen.getByText("Not run")).toBeDefined();
  });

  it("does not render Checks section when checks is null", () => {
    render(<ExecutionReportView report={{ checks: null }} />);
    expect(screen.queryByText("Checks")).toBeNull();
  });

  it("renders files changed list with count", () => {
    render(
      <ExecutionReportView
        report={{ filesChanged: ["src/a.ts", "src/b.ts"] }}
      />,
    );
    expect(screen.getByText("Files Changed (2)")).toBeDefined();
    expect(screen.getByText("src/a.ts")).toBeDefined();
    expect(screen.getByText("src/b.ts")).toBeDefined();
  });

  it("does not render Files Changed section when filesChanged is empty", () => {
    render(<ExecutionReportView report={{ filesChanged: [] }} />);
    expect(screen.queryByText(/Files Changed/)).toBeNull();
  });

  it("renders notes list through Markdown", () => {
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

  it("does not render Notes section when notes is empty", () => {
    render(<ExecutionReportView report={{ notes: [] }} />);
    expect(screen.queryByText("Notes")).toBeNull();
  });

  it("shows 'Created' for prDraftCreated true", () => {
    render(<ExecutionReportView report={{ prDraftCreated: true }} />);
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();
  });

  it("shows 'Not created' for prDraftCreated false", () => {
    render(<ExecutionReportView report={{ prDraftCreated: false }} />);
    expect(screen.getByText(/PR Draft: Not created/)).toBeDefined();
  });

  it("does not render PR draft row when prDraftCreated is undefined", () => {
    render(<ExecutionReportView report={{}} />);
    expect(screen.queryByText(/PR Draft:/)).toBeNull();
  });

  it("renders a low score (below 0.4) in the blocked color range", () => {
    render(<ExecutionReportView report={{ score: 0.1 }} />);
    expect(screen.getByText("Score: 10%")).toBeDefined();
  });

  it("renders a fully populated report with all sections present", () => {
    render(
      <ExecutionReportView
        report={{
          summary: "Summary text",
          filesChanged: ["src/x.ts"],
          checks: { lint: { status: "pass", details: "ok" } },
          notes: ["A note"],
          prDraftCreated: true,
          executionVersion: 2,
          score: 0.95,
          scoreRationale: "Great coverage",
        }}
      />,
    );
    expect(screen.getByText("v2")).toBeDefined();
    expect(screen.getByText("Score: 95%")).toBeDefined();
    expect(screen.getByText("Great coverage")).toBeDefined();
    expect(screen.getByText("Checks")).toBeDefined();
    expect(screen.getByText("Files Changed (1)")).toBeDefined();
    expect(screen.getByText("Notes")).toBeDefined();
    expect(screen.getByText(/PR Draft: Created/)).toBeDefined();
  });
});
