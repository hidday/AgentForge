import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/api/client.ts", () => ({
  api: { sendChatMessage: vi.fn() },
}));

import { ChatPanel } from "./ChatPanel.tsx";
import { api } from "@/api/client.ts";
import type { Artifact } from "@/api/client.ts";

const mockApi = api as unknown as { sendChatMessage: ReturnType<typeof vi.fn> };

describe("ChatPanel - additional branch coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("collapses the message list when the header is clicked again", async () => {
    render(<ChatPanel runId="run-1" artifacts={[]} />);
    expect(screen.getByText(/No messages yet/i)).toBeDefined();

    await userEvent.click(screen.getByRole("button", { name: /Chat with Agent/i }));

    expect(screen.queryByText(/No messages yet/i)).toBeNull();
  });

  it("falls back to a generic error message when the API rejects with a non-Error value", async () => {
    mockApi.sendChatMessage.mockRejectedValue("some string rejection");

    render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText(/ask the agent/i);
    await userEvent.type(input, "hello");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(screen.getByText(/chat request failed/i)).toBeDefined();
    });
  });

  it("does not call the API when the form is submitted with blank/whitespace-only input", async () => {
    const { container } = render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText(/ask the agent/i);
    await userEvent.type(input, "   ");
    // The submit button is disabled for blank input, so dispatch the submit
    // event directly to exercise handleSubmit's own early-return guard.
    fireEvent.submit(container.querySelector("form")!);
    expect(mockApi.sendChatMessage).not.toHaveBeenCalled();
  });

  it("ignores a form submission that arrives while a request is already in flight", async () => {
    let resolveSend!: (v: { reply: string; durationMs: number }) => void;
    mockApi.sendChatMessage.mockReturnValue(
      new Promise((res) => {
        resolveSend = res;
      }),
    );
    const { container } = render(<ChatPanel runId="run-1" artifacts={[]} />);
    const input = screen.getByPlaceholderText(/ask the agent/i);
    await userEvent.type(input, "first message");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1);
    // A second submit while isLoading is true must be a no-op (form's own guard).
    fireEvent.submit(container.querySelector("form")!);
    expect(mockApi.sendChatMessage).toHaveBeenCalledTimes(1);

    resolveSend({ reply: "ok", durationMs: 1 });
    await waitFor(() => expect(screen.queryByText(/agent is thinking/i)).toBeNull());
  });

  it("defaults a ChatMessage artifact's content to an empty string when missing from the payload", () => {
    const artifact: Artifact = {
      id: "a1",
      runId: "run-1",
      type: "ChatMessage",
      version: 1,
      payloadJson: { role: "user" },
      rawText: "",
      createdAt: "2024-01-01T00:00:00Z",
    };
    const { container } = render(<ChatPanel runId="run-1" artifacts={[artifact]} />);
    // The message bubble renders with empty content; just confirm it mounted
    // without throwing and didn't fall back to the "no messages" empty state.
    expect(screen.queryByText(/No messages yet/i)).toBeNull();
    expect(container.querySelector(".whitespace-pre-wrap")).not.toBeNull();
  });

  it("auto-scrolls the anchor into view when scrollIntoView is available", async () => {
    const scrollIntoView = vi.fn();
    // jsdom does not implement scrollIntoView; polyfill it so the component's
    // feature-detection branch takes its "call it" path.
    Element.prototype.scrollIntoView = scrollIntoView;

    mockApi.sendChatMessage.mockResolvedValue({ reply: "ok", durationMs: 1 });
    render(<ChatPanel runId="run-1" artifacts={[]} />);

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());

    // @ts-expect-error -- cleanup the polyfill
    delete Element.prototype.scrollIntoView;
  });
});
