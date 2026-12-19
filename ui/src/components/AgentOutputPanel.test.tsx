import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1234,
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
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders the completed label when output exists but no active process", () => {
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText(/Agent Output \(completed\)/i)).toBeDefined();
  });

  it("renders runtime and stage for an active process", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "claude-code", stage: "Planning" })]}
        output=""
      />,
    );
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Planning")).toBeDefined();
  });

  it("shows elapsed time for an active process based on startedAt", () => {
    const startedAt = new Date(Date.now() - 5000).toISOString();
    render(
      <AgentOutputPanel
        processes={[makeProcess({ startedAt })]}
        output=""
      />,
    );
    expect(screen.getByText(/5s/)).toBeDefined();
  });

  it("formats elapsed time with minutes once over 60 seconds", () => {
    const startedAt = new Date(Date.now() - 90_000).toISOString();
    render(
      <AgentOutputPanel
        processes={[makeProcess({ startedAt })]}
        output=""
      />,
    );
    expect(screen.getByText(/1m 30s/)).toBeDefined();
  });

  it("toggles collapsed state when the header button is clicked", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<AgentOutputPanel processes={[]} output="hello output" />);

    // Expanded by default: raw/parsed toggle should be visible
    expect(screen.getByText("raw")).toBeDefined();

    const header = screen.getByText(/Agent Output \(completed\)/i).closest("button")!;
    await user.click(header);

    expect(screen.queryByText("raw")).toBeNull();

    await user.click(header);
    expect(screen.getByText("raw")).toBeDefined();
  });

  it("shows waiting message when there is no parsed content", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText(/Waiting for output.../)).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const output = JSON.stringify([{ type: "text", text: "Hello from agent" }]);
    render(<AgentOutputPanel processes={[]} output={output} />);

    // Parsed view by default
    expect(screen.getByText("Hello from agent")).toBeDefined();

    const toggleBtn = screen.getByText("raw");
    await user.click(toggleBtn);

    expect(screen.getByText("parsed")).toBeDefined();
    // Raw view shows the raw JSON text, not the parsed block
    expect(screen.getByText(output)).toBeDefined();
  });

  it("renders tool_use blocks and toggles their expansion", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const output = JSON.stringify([
      { type: "tool_use", name: "Bash", input: { command: "ls -la" } },
    ]);
    render(<AgentOutputPanel processes={[]} output={output} />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    const toolToggle = screen.getByText("Bash").closest("button")!;
    await user.click(toolToggle);
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a non-JSON line as a raw fallback block", () => {
    const output = "this is a plain non-json line of agent output";
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText(output)).toBeDefined();
  });

  it("renders tool_result blocks with error styling when isError", () => {
    const output = JSON.stringify([
      { type: "tool_result", content: "Error: failed", is_error: true },
    ]);
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("Error: failed")).toBeDefined();
  });

  it("re-expands when a process becomes active after being collapsed", async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const { rerender } = render(<AgentOutputPanel processes={[]} output="output text" />);

    const header = screen.getByText(/Agent Output \(completed\)/i).closest("button")!;
    await user.click(header);
    expect(screen.queryByText("raw")).toBeNull();

    rerender(
      <AgentOutputPanel processes={[makeProcess()]} output="output text" />,
    );

    expect(await screen.findByText("raw")).toBeDefined();
  });
});
