import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ChatPanel } from "./ChatPanel.tsx";

vi.mock("@/api/client.ts", () => ({
  api: {
    sendChatMessage: vi.fn(),
  },
}));

import { api } from "@/api/client.ts";

const mockApi = api as unknown as { sendChatMessage: ReturnType<typeof vi.fn> };

describe("ChatPanel extra2 coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("falls back to a generic error message when sendChatMessage rejects with a non-Error value", async () => {
    mockApi.sendChatMessage.mockRejectedValue("connection reset");

    render(<ChatPanel runId="run-1" artifacts={[]} />);

    const input = screen.getByRole("textbox");
    await userEvent.type(input, "hello there");
    await userEvent.click(screen.getByRole("button", { name: /send/i }));

    await waitFor(() => {
      expect(screen.getByText(/chat request failed/i)).toBeTruthy();
    });
  });
});
