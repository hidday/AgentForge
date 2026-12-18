import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("@/api/client.ts", () => ({
  api: { answerQuestions: vi.fn() },
}));

import { OpenQuestionsPanel } from "./OpenQuestionsPanel.tsx";
import { api } from "@/api/client.ts";

const mockApi = api as unknown as { answerQuestions: ReturnType<typeof vi.fn> };

const requiredQuestion = {
  id: "q1",
  question: "What is your deployment target?",
  requiredForExecution: true,
};

const optionalQuestion = {
  id: "q2",
  question: "Any performance considerations?",
  requiredForExecution: false,
};

describe("OpenQuestionsPanel - additional branch coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("excludes an unanswered optional question from the submitted payload", async () => {
    mockApi.answerQuestions.mockResolvedValue({ ok: true, run: {} });

    render(
      <OpenQuestionsPanel questions={[requiredQuestion, optionalQuestion]} runId="run-1" />,
    );

    const textareas = screen.getAllByRole("textbox") as HTMLTextAreaElement[];
    await userEvent.type(textareas[0], "Prod target");
    // Leave the optional question's textarea empty.

    await userEvent.click(screen.getByRole("button", { name: /submit answers/i }));

    await waitFor(() => {
      expect(mockApi.answerQuestions).toHaveBeenCalledWith("run-1", [
        { questionId: "q1", answer: "Prod target" },
      ]);
    });
  });

  it("falls back to a generic error message on a non-Error rejection", async () => {
    mockApi.answerQuestions.mockRejectedValue("network blip");

    render(<OpenQuestionsPanel questions={[requiredQuestion]} runId="run-1" />);
    const textarea = screen.getByRole("textbox");
    await userEvent.type(textarea, "Prod target");
    await userEvent.click(screen.getByRole("button", { name: /submit answers/i }));

    await waitFor(() => {
      expect(screen.getByText("Failed to submit answers")).toBeDefined();
    });
  });
});
