import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 123,
    command: "claude",
    runId: "run-1",
    stage: "planner",
    runtime: "claude-code",
    startedAt: new Date(Date.now() - 5_000).toISOString(),
    elapsedMs: 5000,
    ...overrides,
  };
}

const TEXT_LINE = JSON.stringify({
  type: "content_block_delta",
  delta: { type: "text_delta", text: "Thinking about the plan" },
});

const TOOL_USE_LINE = JSON.stringify({
  type: "content_block_start",
  content_block: { type: "tool_use", name: "Read", input: { file_path: "src/foo.ts" } },
});

const TOOL_RESULT_OK_LINE = JSON.stringify({
  tool_use_result: { stdout: "ok output", stderr: "" },
});

const TOOL_RESULT_ERR_LINE = JSON.stringify({
  tool_use_result: "Error: file not found",
});

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows active process runtime/stage and a live indicator when a process is active", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("planner")).toBeDefined();
  });

  it("shows the completed label when output exists but no process is active", () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("toggles collapsed state when the header is clicked, hiding the body", async () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    expect(screen.getByText("Thinking about the plan")).toBeDefined();

    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("Thinking about the plan")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("Thinking about the plan")).toBeDefined();
  });

  it("auto-expands when a run transitions from inactive to active while collapsed", async () => {
    const { rerender } = render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("Thinking about the plan")).toBeNull();

    rerender(<AgentOutputPanel processes={[makeProcess()]} output={TEXT_LINE} />);
    expect(await screen.findByText("Thinking about the plan")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    render(<AgentOutputPanel processes={[]} output={TEXT_LINE} />);
    expect(screen.getByText("Thinking about the plan")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "raw" }));
    expect(screen.queryByText("Thinking about the plan")).toBeNull();
    expect(screen.getByText(TEXT_LINE)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "parsed" }));
    expect(screen.getByText("Thinking about the plan")).toBeDefined();
  });

  it("shows a waiting placeholder in raw view when output is empty but a process is active", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders a tool_use block that can be expanded/collapsed to show its input", async () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_USE_LINE} />);
    expect(screen.getByText("Read")).toBeDefined();
    expect(screen.getByText("src/foo.ts")).toBeDefined();

    await userEvent.click(screen.getByText("Read"));
    expect(screen.queryByText("src/foo.ts")).toBeNull();

    await userEvent.click(screen.getByText("Read"));
    expect(screen.getByText("src/foo.ts")).toBeDefined();
  });

  it("renders a successful tool_result without an error marker", () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_RESULT_OK_LINE} />);
    expect(screen.getByText("ok output")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders a failing tool_result with the error marker", () => {
    render(<AgentOutputPanel processes={[]} output={TOOL_RESULT_ERR_LINE} />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("Error: file not found")).toBeDefined();
  });

  it("shows a waiting placeholder in parsed view when output parses to no blocks", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output={"   \n   "} />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });
});
