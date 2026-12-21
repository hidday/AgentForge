import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "p1",
    pid: 1,
    command: "npm test",
    runId: "r1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: "2024-01-01T00:00:00.000Z",
    elapsedMs: 0,
    ...overrides,
  };
}

describe("AgentOutputPanel", () => {
  it("renders nothing when there's no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows 'Agent Output (completed)' when there is output but no active process", () => {
    render(<AgentOutputPanel processes={[]} output="some output text" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the running process's runtime and stage when active", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("collapses and expands the panel when the header is clicked", async () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="hello" />);
    expect(screen.getByText("hello")).toBeDefined();

    const header = screen.getByText("claude-code").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("hello")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("toggles between parsed and raw view", async () => {
    render(
      <AgentOutputPanel
        processes={[]}
        output={JSON.stringify({ content: [{ type: "text", text: "Hello from agent" }] })}
      />,
    );
    expect(screen.getByText("Hello from agent")).toBeDefined();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("parsed")).toBeDefined();
    // Raw view shows the literal JSON text.
    expect(screen.getByText(/"text":"Hello from agent"/)).toBeDefined();
  });

  it("shows 'Waiting for output...' in raw view when there's no output yet but a process is active", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    // default view is parsed; switch to raw
    return userEvent.click(screen.getByText("raw")).then(() => {
      expect(screen.getByText("Waiting for output...")).toBeDefined();
    });
  });

  it("renders a tool_use block and can expand/collapse its content", async () => {
    const output = JSON.stringify({
      content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
    });
    render(<AgentOutputPanel processes={[]} output={output} />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a tool_result block with error styling when isError", () => {
    const output = JSON.stringify({ tool_use_result: "Error: command not found" });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("Error: command not found")).toBeDefined();
  });

  it("renders a tool_result block without error styling on success", () => {
    const output = JSON.stringify({ tool_use_result: "all good" });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.queryByText("Error")).toBeNull();
    expect(screen.getByText("all good")).toBeDefined();
  });

  it("reopens automatically when a new process becomes active after being collapsed", async () => {
    const { rerender } = render(<AgentOutputPanel processes={[]} output="done output" />);
    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText(/Waiting for output|done output/)).toBeNull();

    rerender(<AgentOutputPanel processes={[makeProcess()]} output="done output" />);
    expect(screen.getByText("done output")).toBeDefined();
  });
});

describe("AgentOutputPanel ElapsedTimer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2024-01-01T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows elapsed seconds and updates as time passes", () => {
    render(<AgentOutputPanel processes={[makeProcess({ startedAt: "2024-01-01T00:00:00.000Z" })]} output="" />);
    expect(screen.getByText("0s")).toBeDefined();

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText("5s")).toBeDefined();
  });

  it("shows minutes and seconds once elapsed time exceeds a minute", () => {
    render(<AgentOutputPanel processes={[makeProcess({ startedAt: "2024-01-01T00:00:00.000Z" })]} output="" />);

    act(() => {
      vi.advanceTimersByTime(65_000);
    });
    expect(screen.getByText("1m 5s")).toBeDefined();
  });
});
