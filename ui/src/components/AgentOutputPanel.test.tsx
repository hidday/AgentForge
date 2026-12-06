import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel, BlockRenderer } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

const PROC: ActiveProcess = {
  id: "p1",
  pid: 1,
  command: "cursor agent",
  runId: "r1",
  stage: "Implementing",
  runtime: "cursor",
  startedAt: new Date(Date.now() - 5000).toISOString(),
  elapsedMs: 0,
};

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders a completed-output header when there are no active processes but there is output", () => {
    render(<AgentOutputPanel processes={[]} output="some prior output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the runtime and stage for an active process", () => {
    render(<AgentOutputPanel processes={[PROC]} output="" />);
    expect(screen.getByText("cursor")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("shows a waiting message when there is no output yet", () => {
    render(<AgentOutputPanel processes={[PROC]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders parsed text blocks from JSON-lines output", () => {
    const line = JSON.stringify({ content: [{ type: "text", text: "Hello from the agent" }] });
    render(<AgentOutputPanel processes={[PROC]} output={line} />);
    expect(screen.getByText("Hello from the agent")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    const line = JSON.stringify({ content: [{ type: "text", text: "Parsed text" }] });
    render(<AgentOutputPanel processes={[PROC]} output={line} />);
    expect(screen.getByText("Parsed text")).toBeDefined();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText(line)).toBeDefined();
    expect(screen.getByText("parsed")).toBeDefined();
  });

  it("collapses and expands the panel body on header click", async () => {
    render(<AgentOutputPanel processes={[PROC]} output="output text" />);
    expect(screen.getByText("output text")).toBeDefined();

    const header = screen.getByText("cursor").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("output text")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("output text")).toBeDefined();
  });

  it("expands and collapses a tool_use block on click", async () => {
    const line = JSON.stringify({
      content: [{ type: "tool_use", name: "Bash", input: { command: "ls" } }],
    });
    render(<AgentOutputPanel processes={[PROC]} output={line} />);
    expect(screen.getByText("Bash")).toBeDefined();

    const toggle = screen.getByText("Bash").closest("button")!;
    await userEvent.click(toggle);
    await userEvent.click(toggle);
    // Should not throw across both toggles
    expect(screen.getByText("Bash")).toBeDefined();
  });

  it("renders a tool_result error block distinctly", () => {
    const line = JSON.stringify({
      content: [{ type: "tool_result", content: "failed to run", is_error: true }],
    });
    render(<AgentOutputPanel processes={[PROC]} output={line} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("failed to run")).toBeDefined();
  });

  it("BlockRenderer renders a top-level 'error' block type", () => {
    render(<BlockRenderer block={{ type: "error", content: "Something went wrong" }} />);
    expect(screen.getByText("Something went wrong")).toBeDefined();
  });

  it("renders a successful tool_result without the error styling or Error label", () => {
    const line = JSON.stringify({
      content: [{ type: "tool_result", content: "ok output", is_error: false }],
    });
    render(<AgentOutputPanel processes={[PROC]} output={line} />);
    expect(screen.queryByText("Error")).toBeNull();
    const pre = screen.getByText("ok output");
    expect(pre.className).toContain("emerald");
  });

  it("shows a waiting placeholder in raw view when there is no output yet", async () => {
    render(<AgentOutputPanel processes={[PROC]} output="" />);
    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("formats the elapsed time in minutes and seconds once a minute has passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:02:05Z"));
    const longRunningProc: ActiveProcess = {
      ...PROC,
      startedAt: "2024-01-01T00:00:00Z",
    };
    render(<AgentOutputPanel processes={[longRunningProc]} output="" />);
    expect(screen.getByText("2m 5s")).toBeDefined();
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });
});
