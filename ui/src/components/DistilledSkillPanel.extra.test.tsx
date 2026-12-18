import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DistilledSkillPanel } from "./DistilledSkillPanel.tsx";

describe("DistilledSkillPanel - loading and error states", () => {
  it("shows a loading indicator when loading is true", () => {
    render(
      <DistilledSkillPanel distilledSkill={null} distillationDecision={null} loading />,
    );
    expect(screen.getByText("Loading distilled skill...")).toBeDefined();
  });

  it("shows the error message when error is set and not loading", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={null}
        error="Failed to load"
      />,
    );
    expect(screen.getByText("Failed to load")).toBeDefined();
    expect(screen.queryByText("Loading distilled skill...")).toBeNull();
  });

  it("prioritizes the loading state over an error when both are set", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={null}
        loading
        error="Failed to load"
      />,
    );
    expect(screen.getByText("Loading distilled skill...")).toBeDefined();
    expect(screen.queryByText("Failed to load")).toBeNull();
  });
});
