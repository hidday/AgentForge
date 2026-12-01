import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";
import type { ParsedBlock } from "@/lib/parseClaudeOutput.ts";

let mockBlocks: ParsedBlock[] = [];

vi.mock("@/lib/parseClaudeOutput.ts", () => ({
  parseClaudeOutput: vi.fn(() => mockBlocks),
}));

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "p1",
    pid: 123,
    command: "claude",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: "2024-01-01T00:00:00Z",
    elapsedMs: 0,
    ...overrides,
  };
}

describe("AgentOutputPanel", () => {
  beforeEach(() => {
    mockBlocks = [];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2024-01-01T00:00:10Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders the completed label when output exists but no process is active", () => {
    mockBlocks = [{ type: "text", content: "done" }];
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("renders process runtime/stage and an elapsed timer when a process is active", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "claude-code", stage: "Implementing" })]}
        output=""
      />,
    );
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
    // 10s elapsed -> "10s"
    expect(screen.getByText("10s")).toBeDefined();
  });

  it("formats elapsed time in minutes and seconds once over 60s", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ startedAt: "2024-01-01T00:00:00Z" })]}
        output=""
      />,
    );
    // System time starts at 00:00:10 (10s elapsed); advance 55s further to 65s.
    act(() => {
      vi.advanceTimersByTime(55_000);
    });
    expect(screen.getByText("1m 5s")).toBeDefined();
  });

  it("shows 'Waiting for output...' in parsed view when there are no blocks", () => {
    mockBlocks = [];
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("toggles collapsed state when the header is clicked", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockBlocks = [{ type: "text", content: "hello" }];
    render(<AgentOutputPanel processes={[]} output="hello" />);
    expect(screen.getByText("hello")).toBeDefined();

    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await user.click(header);
    expect(screen.queryByText("hello")).toBeNull();

    await user.click(header);
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("toggles raw view and shows the raw output string", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockBlocks = [{ type: "text", content: "parsed text" }];
    render(<AgentOutputPanel processes={[]} output="raw output string" />);

    expect(screen.getByText("parsed text")).toBeDefined();
    await user.click(screen.getByText("raw"));
    expect(screen.getByText("raw output string")).toBeDefined();
    expect(screen.queryByText("parsed text")).toBeNull();

    await user.click(screen.getByText("parsed"));
    expect(screen.getByText("parsed text")).toBeDefined();
  });

  it("shows 'Waiting for output...' in raw view when output is empty", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    await user.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders a text block with the message icon", () => {
    mockBlocks = [{ type: "text", content: "Hello from agent" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("renders a tool_use block and toggles its expanded content", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockBlocks = [{ type: "tool_use", content: "ls -la", toolName: "Bash" }];
    render(<AgentOutputPanel processes={[]} output="x" />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await user.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();

    await user.click(screen.getByText("Bash"));
    expect(screen.getByText("ls -la")).toBeDefined();
  });

  it("renders a tool_use block with no content without crashing", () => {
    mockBlocks = [{ type: "tool_use", content: "", toolName: "Read" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Read")).toBeDefined();
  });

  it("renders a non-error tool_result block with emerald styling", () => {
    mockBlocks = [{ type: "tool_result", content: "ok output", isError: false }];
    const { container } = render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("ok output")).toBeDefined();
    expect(container.querySelector(".border-emerald-500\\/40")).not.toBeNull();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders an error tool_result block with the error label and red styling", () => {
    mockBlocks = [{ type: "tool_result", content: "boom", isError: true }];
    const { container } = render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("boom")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
    expect(container.querySelector(".border-red-500\\/50")).not.toBeNull();
  });

  it("renders an 'error' type block with the warning icon", () => {
    mockBlocks = [{ type: "error", content: "Something went wrong" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Something went wrong")).toBeDefined();
  });

  it("renders a 'raw' type block as plain dimmed text", () => {
    mockBlocks = [{ type: "raw", content: "unparsed line" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("unparsed line")).toBeDefined();
  });

  it("re-expands automatically when a process transitions from inactive to active", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    mockBlocks = [{ type: "text", content: "prior output" }];
    const { rerender } = render(<AgentOutputPanel processes={[]} output="prior output" />);
    expect(screen.getByText("prior output")).toBeDefined();

    // Collapse manually
    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await user.click(header);
    expect(screen.queryByText("prior output")).toBeNull();

    // A new active process appears — the panel should auto re-expand.
    rerender(<AgentOutputPanel processes={[makeProcess()]} output="prior output" />);
    expect(screen.getByText("prior output")).toBeDefined();
  });
});
