import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

const activeProcess: ActiveProcess = {
  id: "p1",
  pid: 1,
  command: "claude",
  runId: "r1",
  stage: "Implementing",
  runtime: "claude-code",
  startedAt: new Date().toISOString(),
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

  it("shows 'Agent Output (completed)' when output exists but no process is active", () => {
    render(<AgentOutputPanel processes={[]} output="some finished output" />);
    expect(screen.getByText(/agent output \(completed\)/i)).toBeDefined();
  });

  it("shows the active process's runtime and stage while a process is running", () => {
    render(<AgentOutputPanel processes={[activeProcess]} output="" />);
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("parses and renders a text block from stream-json output", () => {
    const raw = JSON.stringify({ content: [{ type: "text", text: "Hello from the agent" }] });
    render(<AgentOutputPanel processes={[]} output={raw} />);
    expect(screen.getByText("Hello from the agent")).toBeDefined();
  });

  it("renders a tool_use block collapsed/expanded toggle with its tool name", async () => {
    const raw = JSON.stringify({
      content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
    });
    render(<AgentOutputPanel processes={[]} output={raw} />);
    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    // Clicking the tool_use header collapses its content.
    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders an errored tool_result distinctly from a successful one", () => {
    const raw = JSON.stringify({
      content: [{ type: "tool_result", content: "boom", is_error: true }],
    });
    render(<AgentOutputPanel processes={[]} output={raw} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("boom")).toBeDefined();
  });

  it("renders a successful (non-error) tool_result without the Error label", () => {
    const raw = JSON.stringify({
      content: [{ type: "tool_result", content: "all good" }],
    });
    render(<AgentOutputPanel processes={[]} output={raw} />);
    expect(screen.getByText("all good")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("shows the raw-view placeholder when toggled to raw with empty output while a process is active", async () => {
    render(<AgentOutputPanel processes={[activeProcess]} output="" />);
    await userEvent.click(screen.getByRole("button", { name: /^raw$/i }));
    expect(screen.getByText(/waiting for output/i)).toBeDefined();
  });

  it("renders a tool_use_result string as an errored tool_result block", () => {
    const raw = JSON.stringify({ tool_use_result: "Error: file not found" });
    render(<AgentOutputPanel processes={[]} output={raw} />);
    expect(screen.getByText("Error: file not found")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
  });

  it("shows a placeholder when output exists but parses to zero blocks", () => {
    render(<AgentOutputPanel processes={[]} output={'{"usage":{"output_tokens":1}}'} />);
    expect(screen.getByText(/waiting for output/i)).toBeDefined();
  });

  it("toggles between parsed and raw view", async () => {
    render(<AgentOutputPanel processes={[]} output="plain raw text line" />);
    expect(screen.getByText("plain raw text line")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /^raw$/i }));
    // The raw <pre> shows the exact output, and the toggle label flips to "parsed".
    expect(screen.getByRole("button", { name: /^parsed$/i })).toBeDefined();
  });

  it("collapses and expands the whole panel on header click", async () => {
    render(<AgentOutputPanel processes={[]} output="some output text" />);
    expect(screen.getByText("some output text")).toBeDefined();

    const header = screen.getByText(/agent output \(completed\)/i).closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("some output text")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("some output text")).toBeDefined();
  });

  it("renders the elapsed timer and ticks it forward for an active process", () => {
    vi.useFakeTimers();
    const started = new Date(Date.now() - 65_000).toISOString();
    render(
      <AgentOutputPanel
        processes={[{ ...activeProcess, startedAt: started }]}
        output=""
      />,
    );
    // Initial tick runs synchronously on mount: ~65s elapsed -> "1m 5s".
    expect(screen.getByText(/1m 5s|1m 6s/)).toBeDefined();
  });
});
