import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    id: "proc-1",
    pid: 1,
    command: "run",
    runId: "run-1",
    stage: "Implementing",
    runtime: "claude-code",
    startedAt: new Date().toISOString(),
    elapsedMs: 0,
    ...overrides,
  };
}

function ndjson(...objs: unknown[]): string {
  return objs.map((o) => JSON.stringify(o)).join("\n");
}

describe("AgentOutputPanel", () => {
  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows 'Agent Output (completed)' when output exists but nothing is active", () => {
    render(
      <AgentOutputPanel
        processes={[]}
        output={ndjson({ content: [{ type: "text", text: "done" }] })}
      />,
    );
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the active process's runtime and stage when a process is running", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "codex", stage: "AIReview" })]}
        output=""
      />,
    );
    expect(screen.getByText("codex")).toBeDefined();
    expect(screen.getByText("AIReview")).toBeDefined();
  });

  it("shows minutes and seconds in the elapsed timer once a minute has passed", () => {
    const startedAt = new Date(Date.now() - 90_000).toISOString();
    render(
      <AgentOutputPanel processes={[makeProcess({ startedAt })]} output="" />,
    );
    expect(screen.getByText(/^1m \d+s$/)).toBeDefined();
  });

  it("toggles the body visibility when the header is clicked", async () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess()]}
        output={ndjson({ content: [{ type: "text", text: "hello" }] })}
      />,
    );

    expect(screen.getByText("hello")).toBeDefined();

    await userEvent.click(screen.getByText("Implementing"));
    expect(screen.queryByText("hello")).toBeNull();

    await userEvent.click(screen.getByText("claude-code"));
    expect(screen.getByText("hello")).toBeDefined();
  });

  it("renders a text block", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess()]}
        output={ndjson({ content: [{ type: "text", text: "Hello there" }] })}
      />,
    );
    expect(screen.getByText("Hello there")).toBeDefined();
  });

  it("renders a tool_use block and toggles its expanded details", async () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess()]}
        output={ndjson({
          content: [{ type: "tool_use", name: "Bash", input: { command: "ls -la" } }],
        })}
      />,
    );

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await userEvent.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();
  });

  it("renders a successful tool_result block without an error marker", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess()]}
        output={ndjson({
          content: [{ type: "tool_result", content: "all good", is_error: false }],
        })}
      />,
    );
    expect(screen.getByText("all good")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders a failed tool_result block with an error marker", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess()]}
        output={ndjson({
          content: [{ type: "tool_result", content: "boom", is_error: true }],
        })}
      />,
    );
    expect(screen.getByText("boom")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
  });

  it("renders an unparseable line as raw/unknown content", () => {
    render(
      <AgentOutputPanel processes={[makeProcess()]} output={"not json at all, just text"} />,
    );
    expect(screen.getByText("not json at all, just text")).toBeDefined();
  });

  it("shows a waiting message when a process is active but has produced no output", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    const output = ndjson({ content: [{ type: "text", text: "Hello there" }] });
    render(<AgentOutputPanel processes={[makeProcess()]} output={output} />);

    expect(screen.getByText("Hello there")).toBeDefined();

    await userEvent.click(screen.getByText("raw"));
    expect(screen.queryByText("Hello there")).toBeNull();
    expect(screen.getByText(output)).toBeDefined();

    await userEvent.click(screen.getByText("parsed"));
    expect(screen.getByText("Hello there")).toBeDefined();
  });

  it("shows a waiting message in raw mode when output is empty", async () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);

    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeDefined();
  });
});
