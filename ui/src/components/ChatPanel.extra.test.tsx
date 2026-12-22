import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Artifact } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    sendChatMessage: vi.fn(),
  },
}));

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

import { ChatPanel } from "./ChatPanel.tsx";

function makeArtifact(
  role: "user" | "assistant",
  content: string,
  id: string,
  createdAt: string,
): Artifact {
  return {
    id,
    runId: "run-1",
    type: "ChatMessage",
    version: 1,
    payloadJson: { role, content },
    rawText: content,
    createdAt,
  };
}

const RUN_ID = "run-1";

describe("ChatPanel collapse/expand and scroll behavior", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts open, and clicking the header collapses the message list and input form", async () => {
    render(
      <ChatPanel
        runId={RUN_ID}
        artifacts={[makeArtifact("user", "Hello there", "a1", "2024-01-01T00:00:01Z")]}
      />,
    );

    // Open by default: message + input visible
    expect(screen.getByText("Hello there")).toBeDefined();
    expect(screen.getByPlaceholderText(/ask the agent/i)).toBeDefined();

    const header = screen.getByRole("button", { name: /chat with agent/i });
    await userEvent.click(header);

    // Collapsed: message list and input form are no longer rendered
    expect(screen.queryByText("Hello there")).toBeNull();
    expect(screen.queryByPlaceholderText(/ask the agent/i)).toBeNull();
  });

  it("clicking the header a second time re-expands the panel", async () => {
    render(
      <ChatPanel
        runId={RUN_ID}
        artifacts={[makeArtifact("user", "Reopen me", "a1", "2024-01-01T00:00:01Z")]}
      />,
    );

    const header = screen.getByRole("button", { name: /chat with agent/i });
    await userEvent.click(header);
    expect(screen.queryByText("Reopen me")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("Reopen me")).toBeDefined();
    expect(screen.getByPlaceholderText(/ask the agent/i)).toBeDefined();
  });

  it("shows the message-count badge next to the header when there are messages, and omits it when empty", () => {
    const { rerender } = render(<ChatPanel runId={RUN_ID} artifacts={[]} />);
    const header = screen.getByRole("button", { name: /chat with agent/i });
    // No numeric badge when there are no messages
    expect(header.textContent).toBe("Chat with Agent");

    rerender(
      <ChatPanel
        runId={RUN_ID}
        artifacts={[makeArtifact("user", "One", "a1", "2024-01-01T00:00:01Z")]}
      />,
    );
    expect(screen.getByText("1")).toBeDefined();
  });

  it("calls scrollIntoView on the bottom anchor when it is available in the environment", () => {
    const scrollIntoViewSpy = vi.fn();
    // jsdom does not implement scrollIntoView by default; the component
    // guards with a typeof check before calling it, so we must install it
    // on the prototype to exercise the true branch.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (Element.prototype as any).scrollIntoView = scrollIntoViewSpy;

    render(
      <ChatPanel
        runId={RUN_ID}
        artifacts={[makeArtifact("user", "Trigger scroll", "a1", "2024-01-01T00:00:01Z")]}
      />,
    );

    expect(scrollIntoViewSpy).toHaveBeenCalledWith({ behavior: "smooth" });

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    delete (Element.prototype as any).scrollIntoView;
  });
});
