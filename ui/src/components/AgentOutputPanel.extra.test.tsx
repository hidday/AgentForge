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

describe("AgentOutputPanel extra coverage", () => {
  it("renders a successful (non-error) tool_result with the success styling", () => {
    const output = JSON.stringify({ tool_use_result: "Build succeeded" });
    render(<AgentOutputPanel processes={[]} output={output} />);
    expect(screen.getByText("Build succeeded")).toBeTruthy();
    expect(screen.queryByText("Error")).toBeNull();
  });

  it("shows minutes and seconds in the elapsed timer once a run has been active over a minute", () => {
    const startedAt = new Date(Date.now() - 65_000).toISOString();
    render(<AgentOutputPanel processes={[makeProcess({ startedAt })]} output="" />);
    expect(screen.getByText(/^\d+m \d+s$/)).toBeTruthy();
  });

  it("shows the waiting placeholder in raw mode when output is empty but a process is active", async () => {
    render(<AgentOutputPanel processes={[makeProcess()]} output="" />);
    await userEvent.click(screen.getByText("raw"));
    expect(screen.getByText("Waiting for output...")).toBeTruthy();
  });
});
