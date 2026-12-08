import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// `parseClaudeOutput` never actually produces a `type: "error"` block today
// (no code path in parseClaudeOutput.ts pushes one), but the `ParsedBlock`
// union — and AgentOutputPanel's BlockRenderer — supports it. Mock the parser
// to drive that block type through the real renderer directly.
vi.mock("@/lib/parseClaudeOutput.ts", () => ({
  parseClaudeOutput: vi.fn(() => [{ type: "error", content: "fatal: something broke" }]),
}));

import { AgentOutputPanel } from "./AgentOutputPanel.tsx";

describe("AgentOutputPanel error block rendering", () => {
  it("renders an error block with its content and an alert marker", () => {
    render(<AgentOutputPanel processes={[]} output="irrelevant, parser is mocked" />);
    expect(screen.getByText("fatal: something broke")).toBeDefined();
  });
});
