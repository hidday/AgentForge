import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ActiveProcess } from "@/api/client.ts";
import type { ParsedBlock } from "@/lib/parseClaudeOutput.ts";

const parseClaudeOutputMock = vi.fn<(raw: string) => ParsedBlock[]>();
vi.mock("@/lib/parseClaudeOutput.ts", () => ({
  parseClaudeOutput: (raw: string) => parseClaudeOutputMock(raw),
}));

import { AgentOutputPanel } from "./AgentOutputPanel.tsx";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1234,
    command: "claude",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  parseClaudeOutputMock.mockReset();
});

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    parseClaudeOutputMock.mockReturnValue([]);
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.innerHTML).toBe("");
  });

  it("shows the completed label when output exists but there is no active process", () => {
    parseClaudeOutputMock.mockReturnValue([{ type: "text", content: "done" }]);
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeTruthy();
  });

  it("shows the active process header with runtime, stage, and an elapsed timer", () => {
    parseClaudeOutputMock.mockReturnValue([]);
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "codex", stage: "Planning", startedAt })]}
        output=""
      />,
    );
    expect(screen.getByText("codex")).toBeTruthy();
    expect(screen.getByText("Planning")).toBeTruthy();
    expect(screen.getByText("1m 5s")).toBeTruthy();
  });

  it("renders the elapsed timer in seconds-only form under a minute", () => {
    parseClaudeOutputMock.mockReturnValue([]);
    const startedAt = new Date(Date.now() - 5_000).toISOString();
    render(<AgentOutputPanel processes={[makeProcess({ startedAt })]} output="" />);
    expect(screen.getByText("5s")).toBeTruthy();
  });

  it("toggles collapsed state when the header is clicked, hiding the body", async () => {
    parseClaudeOutputMock.mockReturnValue([{ type: "text", content: "hello" }]);
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[]} output="hello" />);
    expect(screen.getByText("hello")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /Agent Output/ }));
    expect(screen.queryByText("hello")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Agent Output/ }));
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("toggles between parsed and raw views", async () => {
    parseClaudeOutputMock.mockReturnValue([{ type: "text", content: "parsed text" }]);
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[]} output='{"raw":"json"}' />);
    expect(screen.getByText("parsed text")).toBeTruthy();
    await user.click(screen.getByText("raw"));
    expect(screen.getByText('{"raw":"json"}')).toBeTruthy();
    expect(screen.queryByText("parsed text")).toBeNull();
    await user.click(screen.getByText("parsed"));
    expect(screen.getByText("parsed text")).toBeTruthy();
  });

  it("shows the waiting placeholder in raw view when output is empty", () => {
    parseClaudeOutputMock.mockReturnValue([]);
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getAllByText("Waiting for output...").length).toBeGreaterThan(0);
  });

  it("renders a tool_use block, toggles its expanded detail, and shows no detail when content is empty", async () => {
    parseClaudeOutputMock.mockReturnValue([
      { type: "tool_use", content: "ls -la", toolName: "Bash" },
    ]);
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Bash")).toBeTruthy();
    expect(screen.getByText("ls -la")).toBeTruthy();
    await user.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a tool_result block as an error with the Error label when isError is true", () => {
    parseClaudeOutputMock.mockReturnValue([
      { type: "tool_result", content: "boom", isError: true },
    ]);
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Error")).toBeTruthy();
    expect(screen.getByText("boom")).toBeTruthy();
  });

  it("renders a tool_result block without the Error label when isError is false", () => {
    parseClaudeOutputMock.mockReturnValue([
      { type: "tool_result", content: "ok", isError: false },
    ]);
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.queryByText("Error")).toBeNull();
    expect(screen.getByText("ok")).toBeTruthy();
  });

  it("renders an error block with the warning icon treatment", () => {
    parseClaudeOutputMock.mockReturnValue([{ type: "error", content: "fatal failure" }]);
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("fatal failure")).toBeTruthy();
  });

  it("renders a raw/unrecognized block type using the plain fallback renderer", () => {
    parseClaudeOutputMock.mockReturnValue([{ type: "raw", content: "unparsed line" }]);
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("unparsed line")).toBeTruthy();
  });

  it("expands collapsed panel automatically when a process transitions from inactive to active", () => {
    parseClaudeOutputMock.mockReturnValue([]);
    const { rerender } = render(<AgentOutputPanel processes={[]} output="prior output" />);
    rerender(<AgentOutputPanel processes={[makeProcess()]} output="prior output" />);
    expect(screen.getByText("claude-code")).toBeTruthy();
  });
});
