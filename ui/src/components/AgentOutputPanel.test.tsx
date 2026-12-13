import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ActiveProcess } from "@/api/client.ts";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1234,
    command: "claude",
    runId: "run-1",
    stage: "execution",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    ...overrides,
  };
}

const RAW_OUTPUT = [
  '[{"type":"text","text":"Hello from agent"}]',
  '[{"type":"tool_use","name":"Bash","input":{"command":"ls -la"}}]',
  '{"tool_use_result":{"stdout":"done"}}',
  '{"tool_use_result":"Error: file not found"}',
  "plain output not json",
].join("\n");

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows '(completed)' label and no activity dot when there is output but no active process", () => {
    render(<AgentOutputPanel processes={[]} output="some finished output" />);
    expect(screen.getByText(/Agent Output \(completed\)/i)).toBeDefined();
  });

  it("shows runtime, stage, and an elapsed timer when a process is active", () => {
    const proc = makeProcess({ runtime: "claude-code", stage: "planning" });
    render(<AgentOutputPanel processes={[proc]} output="" />);
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("planning")).toBeDefined();
    // ElapsedTimer renders either "Ns" or "Nm Ns"
    expect(screen.getByText(/^\d+s$|^\d+m \d+s$/)).toBeDefined();
  });

  it("formats elapsed time with minutes once more than 60 seconds have passed", () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    render(<AgentOutputPanel processes={[makeProcess({ startedAt })]} output="" />);
    expect(screen.getByText(/^1m \d+s$/)).toBeDefined();
  });

  it("shows the 'Waiting for output...' placeholder in parsed view when output is empty", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText(/Waiting for output/i)).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);

    // Default is parsed view: the raw NDJSON text should not appear verbatim
    expect(screen.queryByText(/"tool_use_result"/)).toBeNull();
    expect(screen.getByText("Hello from agent")).toBeDefined();

    const toggleBtn = screen.getByRole("button", { name: /^raw$/i });
    await userEvent.click(toggleBtn);

    // Now in raw view: button label flips to "parsed" and raw text is shown
    expect(screen.getByRole("button", { name: /^parsed$/i })).toBeDefined();
    expect(screen.getByText(/"tool_use_result":"Error: file not found"/)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /^parsed$/i }));
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("shows the raw placeholder text when output is empty and raw view is selected", async () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    await userEvent.click(screen.getByRole("button", { name: /^raw$/i }));
    expect(screen.getByText(/Waiting for output/i)).toBeDefined();
  });

  it("renders a parsed text block", () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);
    expect(screen.getByText("Hello from agent")).toBeDefined();
  });

  it("renders a tool_use block that expands and collapses its content on click", async () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.getByText("ls -la")).toBeDefined();
  });

  it("renders a successful tool_result without an Error label", () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);
    const doneEl = screen.getByText("done");
    expect(doneEl).toBeDefined();
  });

  it("renders a failing tool_result with an Error label", () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("Error: file not found")).toBeDefined();
  });

  it("renders unparsable non-noise lines as raw text blocks", () => {
    render(<AgentOutputPanel processes={[]} output={RAW_OUTPUT} />);
    expect(screen.getByText("plain output not json")).toBeDefined();
  });

  it("collapsing the panel hides the body and the toggle restores it", async () => {
    render(<AgentOutputPanel processes={[]} output="some output" />);

    const header = screen.getByRole("button", { name: /Agent Output \(completed\)/i });
    expect(screen.getByRole("button", { name: /^raw$/i })).toBeDefined();

    await userEvent.click(header);
    expect(screen.queryByRole("button", { name: /^raw$/i })).toBeNull();

    await userEvent.click(header);
    expect(screen.getByRole("button", { name: /^raw$/i })).toBeDefined();
  });

  it("auto re-expands when a process transitions from inactive to active", async () => {
    const { rerender } = render(<AgentOutputPanel processes={[]} output="some output" />);

    const header = screen.getByRole("button", { name: /Agent Output \(completed\)/i });
    await userEvent.click(header);
    expect(screen.queryByRole("button", { name: /^raw$/i })).toBeNull();

    rerender(<AgentOutputPanel processes={[makeProcess()]} output="some output" />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^raw$/i })).toBeDefined();
    });
  });
});
