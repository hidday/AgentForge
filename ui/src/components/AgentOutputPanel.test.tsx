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
    elapsedMs: 1000,
    ...overrides,
  };
}

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the completed label when output exists but no process is active", () => {
    render(<AgentOutputPanel processes={[]} output="hello output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeTruthy();
  });

  it("shows runtime and stage for an active process", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "codex", stage: "AIReview" })]}
        output=""
      />,
    );
    expect(screen.getByText("codex")).toBeTruthy();
    expect(screen.getByText("AIReview")).toBeTruthy();
  });

  it("toggles collapsed state when the header is clicked", async () => {
    render(<AgentOutputPanel processes={[]} output="some raw text" />);
    expect(screen.getByText("some raw text")).toBeTruthy();
    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("some raw text")).toBeNull();
    await userEvent.click(header);
    expect(screen.getByText("some raw text")).toBeTruthy();
  });

  it("renders a raw block for unparseable, non-JSON output by default", () => {
    render(<AgentOutputPanel processes={[]} output="plain unstructured line" />);
    expect(screen.getByText("plain unstructured line")).toBeTruthy();
  });

  it("switches between parsed and raw views", async () => {
    const output = JSON.stringify({
      type: "content_block_delta",
      delta: { type: "text_delta", text: "Hello from agent" },
    });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Hello from agent")).toBeTruthy();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText(output)).toBeTruthy();

    await userEvent.click(screen.getByText("parsed"));
    expect(screen.getByText("Hello from agent")).toBeTruthy();
  });

  it("renders a tool_use block and toggles its expanded input", async () => {
    const output = JSON.stringify({
      type: "content_block_start",
      content_block: { type: "tool_use", name: "Bash", input: { command: "ls -la" } },
    });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Bash")).toBeTruthy();
    expect(screen.getByText("ls -la")).toBeTruthy();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders an error tool_result with the error styling", () => {
    const output = JSON.stringify({ tool_use_result: "Error: file not found" });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Error")).toBeTruthy();
    expect(screen.getByText("Error: file not found")).toBeTruthy();
  });

  it("shows the waiting placeholder when output is empty but a process is active", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeTruthy();
  });
});
