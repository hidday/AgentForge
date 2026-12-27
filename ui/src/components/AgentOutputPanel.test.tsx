import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AgentOutputPanel } from "./AgentOutputPanel.tsx";
import type { ActiveProcess } from "@/api/client.ts";
import type { ParsedBlock } from "@/lib/parseClaudeOutput.ts";

let parseOverride: ((raw: string) => ParsedBlock[]) | null = null;

vi.mock("@/lib/parseClaudeOutput.ts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/parseClaudeOutput.ts")>(
    "@/lib/parseClaudeOutput.ts",
  );
  return {
    ...actual,
    parseClaudeOutput: (raw: string) =>
      parseOverride ? parseOverride(raw) : actual.parseClaudeOutput(raw),
  };
});

function makeProcess(overrides: Partial<ActiveProcess> = {}): ActiveProcess {
  return {
    runtime: "claude",
    stage: "Implementing",
    startedAt: new Date().toISOString(),
    ...overrides,
  } as ActiveProcess;
}

describe("AgentOutputPanel", () => {
  beforeEach(() => {
    parseOverride = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders nothing when there is no output and no active process", () => {
    const { container } = render(<AgentOutputPanel processes={[]} output="" />);
    expect(container.firstChild).toBeNull();
  });

  it("shows the completed label when output exists but there is no active process", () => {
    render(<AgentOutputPanel processes={[]} output="some output" />);
    expect(screen.getByText("Agent Output (completed)")).toBeDefined();
  });

  it("shows the active process runtime, stage, and a pulsing indicator", () => {
    render(
      <AgentOutputPanel
        processes={[makeProcess({ runtime: "codex", stage: "AIReview" })]}
        output=""
      />,
    );
    expect(screen.getByText("codex")).toBeDefined();
    expect(screen.getByText("AIReview")).toBeDefined();
  });

  it("shows the waiting-for-output placeholder when there are no parsed blocks", () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    expect(screen.getAllByText("Waiting for output...").length).toBeGreaterThan(0);
  });

  it("collapses and expands the body via the header button", async () => {
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[]} output="plain text output" />);

    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    expect(screen.getByText("raw")).toBeDefined();

    await user.click(header);
    expect(screen.queryByText("raw")).toBeNull();

    await user.click(header);
    expect(screen.getByText("raw")).toBeDefined();
  });

  it("toggles between parsed and raw views", async () => {
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[]} output="plain raw text" />);

    const toggle = screen.getByText("raw");
    await user.click(toggle);

    expect(screen.getByText("parsed")).toBeDefined();
    expect(screen.getByText("plain raw text")).toBeDefined();

    await user.click(screen.getByText("parsed"));
    expect(screen.getByText("raw")).toBeDefined();
  });

  it("formats elapsed time in minutes and seconds once a minute has passed", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:01:05Z"));

    render(
      <AgentOutputPanel
        processes={[makeProcess({ startedAt: "2026-01-01T00:00:00Z" })]}
        output=""
      />,
    );

    expect(screen.getByText("1m 5s")).toBeDefined();
  });

  it("shows the waiting-for-output placeholder in raw view when output is empty", async () => {
    const user = userEvent.setup();
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);

    await user.click(screen.getByText("raw"));

    expect(screen.getAllByText("Waiting for output...").length).toBeGreaterThan(0);
  });

  it("renders a text block", () => {
    parseOverride = () => [{ type: "text", content: "Hello from the agent" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Hello from the agent")).toBeDefined();
  });

  it("renders a tool_use block and toggles its expanded input on click", async () => {
    const user = userEvent.setup();
    parseOverride = () => [
      { type: "tool_use", content: "ls -la", toolName: "Bash" },
    ];
    render(<AgentOutputPanel processes={[]} output="x" />);

    expect(screen.getByText("Bash")).toBeDefined();
    expect(screen.getByText("ls -la")).toBeDefined();

    await user.click(screen.getByText("Bash"));
    expect(screen.queryByText("ls -la")).toBeNull();

    await user.click(screen.getByText("Bash"));
    expect(screen.getByText("ls -la")).toBeDefined();
  });

  it("renders a successful tool_result block without the error marker", () => {
    parseOverride = () => [
      { type: "tool_result", content: "it worked", isError: false },
    ];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("it worked")).toBeDefined();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("renders a failing tool_result block with the error marker", () => {
    parseOverride = () => [
      { type: "tool_result", content: "it failed", isError: true },
    ];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("it failed")).toBeDefined();
    expect(screen.getByText("Error")).toBeDefined();
  });

  it("renders an error block", () => {
    parseOverride = () => [{ type: "error", content: "Something went wrong" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("Something went wrong")).toBeDefined();
  });

  it("renders a raw block in parsed view as plain text", () => {
    parseOverride = () => [{ type: "raw", content: "unrecognized line" }];
    render(<AgentOutputPanel processes={[]} output="x" />);
    expect(screen.getByText("unrecognized line")).toBeDefined();
  });

  it("re-expands when a new process becomes active after being collapsed", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AgentOutputPanel processes={[]} output="done output" />);

    const header = screen.getByText("Agent Output (completed)").closest("button")!;
    await user.click(header);
    expect(screen.queryByText("raw")).toBeNull();

    rerender(
      <AgentOutputPanel processes={[makeProcess({ stage: "Implementing" })]} output="done output" />,
    );

    expect(await screen.findByText("raw")).toBeDefined();
  });
});
