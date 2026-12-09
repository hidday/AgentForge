import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatPanel } from "./ChatPanel.tsx";
import type { Artifact } from "@/api/client.ts";

vi.mock("@/api/client.ts", () => ({
  api: {
    sendChatMessage: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";

const mockApi = api as unknown as { sendChatMessage: ReturnType<typeof vi.fn> };

function makeArtifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: "a1",
    runId: "run-1",
    type: "ChatMessage",
    version: 1,
    payloadJson: { role: "user", content: "hi" },
    rawText: "",
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("ChatPanel extra coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("auto-scrolls to the bottom anchor when the message count changes", async () => {
    const { rerender } = render(<ChatPanel runId="run-1" artifacts={[]} />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();

    (Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mockClear();
    rerender(<ChatPanel runId="run-1" artifacts={[makeArtifact()]} />);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth" });
  });

  it("collapses the panel when the header toggle is clicked, and expands again", async () => {
    render(<ChatPanel runId="run-1" artifacts={[makeArtifact()]} />);
    expect(screen.getByText("hi")).toBeTruthy();

    const header = screen.getByText("Chat with Agent").closest("button")!;
    await userEvent.click(header);
    expect(screen.queryByText("hi")).toBeNull();

    await userEvent.click(header);
    expect(screen.getByText("hi")).toBeTruthy();
  });

  it("sends a chat message and clears the input on success", async () => {
    mockApi.sendChatMessage.mockResolvedValue({ reply: "ok", durationMs: 10 });
    render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText("Ask the agent about this run…");
    await userEvent.type(input, "What is this run doing?");
    await userEvent.click(screen.getByRole("button", { name: /Send/ }));
    expect(mockApi.sendChatMessage).toHaveBeenCalledWith("run-1", "What is this run doing?");
    await vi.waitFor(() => expect((input as HTMLInputElement).value).toBe(""));
  });

  it("does not submit when the input is only whitespace", async () => {
    render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText("Ask the agent about this run…");
    await userEvent.type(input, "   ");
    const form = input.closest("form")!;
    form.requestSubmit();
    expect(mockApi.sendChatMessage).not.toHaveBeenCalled();
  });

  it("defaults content to an empty string when the artifact payload omits it", () => {
    render(
      <ChatPanel
        runId="run-1"
        artifacts={[makeArtifact({ payloadJson: { role: "user" } })]}
      />,
    );
    // No crash, and no message text is rendered for the contentless message.
    expect(screen.queryByText("hi")).toBeNull();
  });

  it("shows an error message when the chat request fails", async () => {
    mockApi.sendChatMessage.mockRejectedValue(new Error("agent unavailable"));
    render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText("Ask the agent about this run…");
    await userEvent.type(input, "hello");
    await userEvent.click(screen.getByRole("button", { name: /Send/ }));
    expect(await screen.findByText("agent unavailable")).toBeTruthy();
  });
});
