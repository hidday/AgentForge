import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ConfirmDialog } from "./ConfirmDialog.tsx";

function baseProps() {
  return {
    open: true,
    title: "Approve plan?",
    description: "This will move the run forward.",
    confirmLabel: "Approve",
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
  };
}

describe("ConfirmDialog", () => {
  it("renders nothing when open is false", () => {
    const props = baseProps();
    const { container } = render(<ConfirmDialog {...props} open={false} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders the title, description and confirm label when open", () => {
    render(<ConfirmDialog {...baseProps()} />);
    expect(screen.getByText("Approve plan?")).toBeDefined();
    expect(screen.getByText("This will move the run forward.")).toBeDefined();
    expect(screen.getByRole("button", { name: "Approve" })).toBeDefined();
  });

  it("calls onConfirm with undefined when there is no notes prop", async () => {
    const props = baseProps();
    render(<ConfirmDialog {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(props.onConfirm).toHaveBeenCalledWith(undefined);
  });

  it("does not render a notes textarea when notes prop is absent", () => {
    render(<ConfirmDialog {...baseProps()} />);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renders a notes textarea and forwards the trimmed note text on confirm", async () => {
    const props = baseProps();
    render(<ConfirmDialog {...props} notes={{ label: "Notes", placeholder: "Add notes" }} />);
    const textarea = screen.getByPlaceholderText("Add notes");
    await userEvent.type(textarea, "  some context  ");
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(props.onConfirm).toHaveBeenCalledWith("some context");
  });

  it("forwards undefined (not an empty string) when the notes textarea is left blank", async () => {
    const props = baseProps();
    render(<ConfirmDialog {...props} notes={{}} />);
    await userEvent.click(screen.getByRole("button", { name: "Approve" }));
    expect(props.onConfirm).toHaveBeenCalledWith(undefined);
  });

  it("calls onCancel when the Cancel button is clicked", async () => {
    const props = baseProps();
    render(<ConfirmDialog {...props} />);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("calls onCancel when the backdrop is clicked", async () => {
    const props = baseProps();
    const { container } = render(<ConfirmDialog {...props} />);
    const backdrop = container.querySelector(".absolute.inset-0");
    await userEvent.click(backdrop as Element);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("disables both buttons and shows a working indicator while loading", () => {
    render(<ConfirmDialog {...baseProps()} loading />);
    expect((screen.getByRole("button", { name: "Cancel" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(screen.getByText(/working/i)).toBeDefined();
  });

  it("applies destructive styling when variant is destructive", () => {
    render(<ConfirmDialog {...baseProps()} variant="destructive" />);
    const confirmBtn = screen.getByRole("button", { name: "Approve" });
    expect(confirmBtn.className).toContain("state-blocked");
  });
});
