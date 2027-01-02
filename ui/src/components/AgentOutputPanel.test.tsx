import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ParsedBlock } from "@/lib/parseClaudeOutput.ts";
import type { ActiveProcess } from "@/api/client.ts";

let mockBlocks: ParsedBlock[] = [];
vi.mock("@/lib/parseClaudeOutput.ts", () => ({
  parseClaudeOutput: vi.fn(() => mockBlocks),
}));

import { AgentOutputPanel } from "./AgentOutputPanel.tsx";

function makeProc(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1,
    command: "pnpm test",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    ...overrides,
  };
}

describe("AgentOutputPanel", () => {
  beforeEach(() => {
    mockBlocks = [];
  });

  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the running header with runtime and stage for an active process", () => {
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    expect(screen.getByText("claude-code")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("shows the completed label when there is output but no active process", () => {
    mockBlocks = [{ type: "text", content: "done" }];
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("collapses and expands the panel body when the header is clicked", async () => {
    mockBlocks = [{ type: "text", content: "hello" }];
    render(<AgentOutputPanel processes={[]} output="hello" />);
    expect(screen.getByText("hello")).toBeDefined();

    await userEvent.click(screen.getByText("Agent Output (completed)"));
    expect(screen.queryByText("hello")).toBeNull();

    await userEvent.click(screen.getByText("Agent Output (completed)"));
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("auto-expands when a process transitions from inactive to active", async () => {
    mockBlocks = [{ type: "text", content: "hello" }];
    const { rerender } = render(<AgentOutputPanel processes={[]} output="hello" />);
    await userEvent.click(screen.getByText("Agent Output (completed)"));
    expect(screen.queryByText("hello")).toBeNull();

    rerender(<AgentOutputPanel processes={[makeProc()]} output="hello" />);
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    mockBlocks = [{ type: "text", content: "parsed text" }];
    render(<AgentOutputPanel processes={[]} output="raw ndjson text" />);
    expect(screen.getByText("parsed text")).toBeDefined();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("raw ndjson text")).toBeDefined();
    expect(screen.queryByText("parsed text")).toBeNull();

    await userEvent.click(screen.getByText("parsed"));
    expect(screen.getByText("parsed text")).toBeDefined();
  });

  it("shows a waiting placeholder in raw view when output is empty", async () => {
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("shows a waiting placeholder in parsed view when there are no blocks", () => {
    mockBlocks = [];
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders a text block", () => {
    mockBlocks = [{ type: "text", content: "Here is my plan" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Here is my plan")).toBeDefined();
  });

  it("renders a tool_use block collapsed/expanded via its toggle", async () => {
    mockBlocks = [{ type: "tool_use", toolName: "Bash", content: "ls -la" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a successful tool_result without an error label", () => {
    mockBlocks = [{ type: "tool_result", content: "build succeeded", isError: false }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("build succeeded")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders a failing tool_result with the error label", () => {
    mockBlocks = [{ type: "tool_result", content: "build failed", isError: true }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Error")).toBeDefined();
    expect(screen.getByText("build failed")).toBeDefined();
  });

  it("renders an error block", () => {
    mockBlocks = [{ type: "error", content: "fatal: something broke" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("fatal: something broke")).toBeDefined();
  });

  it("renders a raw/unrecognized block through the default fallback", () => {
    mockBlocks = [{ type: "raw", content: "unparsed line" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("unparsed line")).toBeDefined();
  });
});
