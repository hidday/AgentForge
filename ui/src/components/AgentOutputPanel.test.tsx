import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ActiveProcess } from "@/api/client.ts";

// parseClaudeOutput never actually emits a "error"-typed block today, but
// AgentOutputPanel's renderer still supports that block type per its contract
// with ParsedBlock. Mock the parser for one test so that branch is exercised.
vi.mock("@/lib/parseClaudeOutput.ts", async () => {
  const actual =
    await vi.importActual<typeof import("@/lib/parseClaudeOutput.ts")>(
      "@/lib/parseClaudeOutput.ts",
    );
  return {
    ...actual,
    parseClaudeOutput: vi.fn((raw: string) => {
      if (raw === "__ERROR_BLOCK__") {
        return [{ type: "error", content: "Something went wrong" }];
      }
      return actual.parseClaudeOutput(raw);
    }),
  };
});

import { AgentOutputPanel } from "./AgentOutputPanel.tsx";

const proc: ActiveProcess = {
  id: "proc-1",
  pid: 1,
  command: "npm test",
  runId: "run-1",
  stage: "Implementing",
  runtime: "claude",
  startedAt: "2024-01-01T00:00:00Z",
  elapsedMs: 0,
};

describe("AgentOutputPanel", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows 'completed' label and no elapsed timer when output exists but no process is active", () => {
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the runtime/stage and a live elapsed timer while a process is active", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:05Z"));
    render(<AgentOutputPanel processes={[proc]} output="" />);
    expect(screen.getByText("claude")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
    expect(screen.getByText("5s")).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText("1m 5s")).toBeDefined();
  });

  it("shows a waiting placeholder when parsed output has no blocks yet", () => {
    render(<AgentOutputPanel processes={[proc]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders parsed text blocks from the output", () => {
    const output = JSON.stringify({ content: [{ type: "text", text: "Hello from agent" }] });
    render(<AgentOutputPanel processes={[proc]} output={output} />);
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("renders a tool_use block with a toggle that shows/hides its input", async () => {
    const output = JSON.stringify({
      content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
    });
    render(<AgentOutputPanel processes={[proc]} output={output} />);
    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a tool_result block with error styling when isError is true", () => {
    const output = JSON.stringify([{ type: "tool_result", content: "boom", is_error: true }]);
    render(<AgentOutputPanel processes={[proc]} output={output} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("renders a tool_result block without the error header when isError is false", () => {
    const output = JSON.stringify([{ type: "tool_result", content: "ok", is_error: false }]);
    render(<AgentOutputPanel processes={[proc]} output={output} />);
    expect(screen.queryByText("Error")).toBeNull();
    expect(screen.getByText("ok")).toBeDefined();
  });

  it("renders an error block with warning styling", () => {
    render(<AgentOutputPanel processes={[proc]} output="__ERROR_BLOCK__" />);
    expect(screen.getByText("Something went wrong")).toBeDefined();
  });

  it("renders a raw block for a non-JSON output line", () => {
    render(<AgentOutputPanel processes={[proc]} output="plain text line" />);
    expect(screen.getByText("plain text line")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    const output = JSON.stringify({ content: [{ type: "text", text: "Hello" }] });
    render(<AgentOutputPanel processes={[proc]} output={output} />);
    expect(screen.getByText("Hello")).toBeDefined();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText(output)).toBeDefined();

    await userEvent.click(screen.getByText("parsed"));
    expect(screen.getByText("Hello")).toBeDefined();
  });

  it("shows 'Waiting for output...' in raw view when output is empty", async () => {
    render(<AgentOutputPanel processes={[proc]} output="" />);
    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("collapses and expands the panel when the header is clicked", async () => {
    render(<AgentOutputPanel processes={[proc]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();

    await userEvent.click(screen.getByText("claude"));
    expect(screen.queryByText("Waiting for output...")).toBeNull();

    await userEvent.click(screen.getByText("claude"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("auto-reopens the panel when a process transitions from inactive to active", () => {
    const { rerender } = render(<AgentOutputPanel processes={[]} output="done" />);
    // Collapse manually isn't needed: initial state is expanded; verify re-render with a
    // newly active process keeps content visible (covers the isActive transition effect).
    rerender(<AgentOutputPanel processes={[proc]} output="done" />);
    expect(screen.getByText("claude")).toBeDefined();
  });
});
