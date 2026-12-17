import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "p1",
    pid: 123,
    command: "claude",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    ...overrides,
  };
}

const TEXT_LINE = JSON.stringify({ content: [{ type: "text", text: "Hello from agent" }] });
const TOOL_USE_LINE = JSON.stringify({
  content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
});
const TOOL_RESULT_ERROR_LINE = JSON.stringify({
  content: [{ type: "tool_result", content: "Error: boom", is_error: true }],
});
const TOOL_RESULT_OK_LINE = JSON.stringify({
  content: [{ type: "tool_result", content: "all good", is_error: false }],
});
const RAW_LINE = "plain unparsed log line";

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders the 'Agent Output (completed)' label when there is output but no active process", () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    expect(screen.getByText(/Agent Output \(completed\)/i)).toBeDefined();
  });

  it("renders the runtime and stage for an active process", () => {
    const proc = makeProcess({ runtime: "claude-code", stage: "Implementing" });
    render(<AgentOutputPanel processes={[proc]} output="" />);

    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("shows an elapsed timer for an active process", () => {
    const proc = makeProcess({ startedAt: new Date().toISOString() });
    render(<AgentOutputPanel processes={[proc]} output="" />);

    expect(screen.getByText(/^(\d+m\s)?\d+s$/)).toBeDefined();
  });

  it("shows 'Waiting for output...' in the parsed view when active but no output yet", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText(/Waiting for output/i)).toBeDefined();
  });

  it("shows 'Waiting for output...' in the raw view too", async () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    await userEvent.click(screen.getByRole("button", { name: /raw/i }));
    expect(screen.getByText(/Waiting for output/i)).toBeDefined();
  });

  it("renders parsed text blocks from stream-json output", () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("renders a tool_use block with its tool name, and expands/collapses its input on click", async () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_USE_LINE} />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.getByText("ls -la")).toBeDefined();
  });

  it("renders a tool_result block with error styling when isError is true", () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_RESULT_ERROR_LINE} />);

    expect(screen.getByText("Error: boom")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
  });

  it("renders a tool_result block without the error label when isError is false", () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_RESULT_OK_LINE} />);

    expect(screen.getByText("all good")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("falls back to a raw block for an unparseable, non-noise line", () => {
    render(<AgentOutputPanel processes={[]} output={RAW_LINE} />);
    expect(screen.getByText(RAW_LINE)).toBeDefined();
  });

  it("switches between parsed and raw views via the toggle button", async () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);

    expect(screen.getByText("Hello from agent")).toBeDefined();
    expect(screen.queryByText(TEXT_LINE)).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /raw/i }));
    expect(screen.getByText(TEXT_LINE)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /parsed/i }));
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("collapses and re-expands the panel body when the header is clicked", async () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);

    expect(screen.getByRole("button", { name: /raw/i })).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /Agent Output/i }));
    expect(screen.queryByRole("button", { name: /raw/i })).toBeNull();
    expect(screen.queryByText("Hello from agent")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /Agent Output/i }));
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });
});
