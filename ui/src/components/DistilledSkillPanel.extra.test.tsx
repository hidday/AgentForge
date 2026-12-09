import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DistilledSkillPanel } from "./DistilledSkillPanel.tsx";

describe("DistilledSkillPanel extra coverage", () => {
  it("shows a loading indicator when loading is true", () => {
    render(
      <DistilledSkillPanel distilledSkill={null} distillationDecision={null} loading={true} />,
    );
    expect(screen.getByText("Loading distilled skill...")).toBeTruthy();
  });

  it("shows an error message when error is set, even if loading is also passed as false", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={null}
        error="Failed to load skill"
      />,
    );
    expect(screen.getByText("Failed to load skill")).toBeTruthy();
  });

  it("prioritizes the loading state over an error when both are set", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={null}
        loading={true}
        error="should not show"
      />,
    );
    expect(screen.getByText("Loading distilled skill...")).toBeTruthy();
    expect(screen.queryByText("should not show")).toBeNull();
  });
});
