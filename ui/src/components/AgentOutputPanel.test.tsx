import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ActiveProcess } from "@/api/client.ts";

function makeProc(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "p1",
    pid: 1,
    command: "claude",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude",
    startedAt: "2024-01-01T00:00:00Z",
    elapsedMs: 0,
    ...overrides,
  };
}

function textEvent(text: string) {
  return JSON.stringify({ content: [{ type: "text", text }] });
}

function toolUseEvent(name: string, input: Record<string, unknown>) {
  return JSON.stringify({ content: [{ type: "tool_use", name, input }] });
}

function toolResultEvent(content: string, isError = false) {
  return JSON.stringify({ content: [{ type: "tool_result", content, is_error: isError }] });
}

describe("AgentOutputPanel", () => {
  afterEach(() => {
    vi.doUnmock("@/lib/parseClaudeOutput.ts");
    vi.resetModules();
  });

  async function importPanel() {
    const mod = await import("./AgentOutputPanel.tsx");
    return mod.AgentOutputPanel;
  }

  it("renders nothing when there's no output and no active process", async () => {
    const AgentOutputPanel = await importPanel();
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("renders the completed-state label when output exists but there is no active process", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[]} output={textEvent("done")} />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the active process's runtime and stage in the header", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    expect(screen.getByText("claude")).toBeDefined();
    expect(screen.getByText("Implementing")).toBeDefined();
  });

  it("toggles collapsed state when the header is clicked", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[makeProc()]} output={textEvent("hello")} />);
    expect(screen.getByText("hello")).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /claude/ }));
    expect(screen.queryByText("hello")).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: /claude/ }));
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("shows 'Waiting for output...' when there are no parsed blocks yet", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders a text block with a message icon", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[]} output={textEvent("Hello there")} />);
    expect(screen.getByText("Hello there")).toBeDefined();
  });

  it("renders a tool_use block and toggles its expanded detail", async () => {
    const AgentOutputPanel = await importPanel();
    render(
      <AgentOutputPanel
        processes={[]}
        output={toolUseEvent("Bash", { command: "ls -la" })}
      />,
    );
    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.getByText("ls -la")).toBeDefined();
  });

  it("renders a successful tool_result without an error marker", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[]} output={toolResultEvent("output ok")} />);
    expect(screen.getByText("output ok")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders a failed tool_result with an error marker", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[]} output={toolResultEvent("boom", true)} />);
    expect(screen.getByText("boom")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
  });

  it("toggles between parsed and raw output views", async () => {
    const AgentOutputPanel = await importPanel();
    const output = textEvent("parsed text");
    render(<AgentOutputPanel processes={[]} output={output} />);

    expect(screen.getByText("parsed text")).toBeDefined();
    await userEvent.click(screen.getByRole("button", { name: "raw" }));
    expect(screen.getByText(output)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: "parsed" }));
    expect(screen.getByText("parsed text")).toBeDefined();
  });

  it("shows a placeholder in raw view when output is empty", async () => {
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[makeProc()]} output="" />);
    await userEvent.click(screen.getByRole("button", { name: "raw" }));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("renders an 'error' and 'raw' parsed block type via BlockRenderer's fallback branches", async () => {
    vi.doMock("@/lib/parseClaudeOutput.ts", () => ({
      parseClaudeOutput: () => [
        { type: "error", content: "something broke" },
        { type: "raw", content: "unrecognized line" },
      ],
    }));
    const AgentOutputPanel = await importPanel();
    render(<AgentOutputPanel processes={[]} output="anything" />);
    expect(screen.getByText("something broke")).toBeDefined();
    expect(screen.getByText("unrecognized line")).toBeDefined();
  });
});
