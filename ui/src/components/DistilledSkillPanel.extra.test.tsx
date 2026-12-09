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

  it("renders the displaced skill id when present", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={{
          id: "skill-1",
          repoSlug: "org/repo",
          name: "My Skill",
          description: "A description",
          taskCategory: "testing",
          skillMarkdown: "# Skill body",
          utilityScore: 0.5,
          lastUsedAt: new Date().toISOString(),
        }}
        distillationDecision={{
          shouldPersist: true,
          reason: "High utility",
          taskCategory: "testing",
          name: "My Skill",
          description: "A description",
          displacedSkillId: "old-skill-id-12345",
        }}
      />,
    );
    expect(screen.getByText(/Displaced skill:/)).toBeTruthy();
    expect(screen.getByText(/old-skil/)).toBeTruthy();
  });

  it("falls back through the name and description chain when distilledSkill is null", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={{
          shouldPersist: true,
          reason: "Reusable pattern",
          taskCategory: "infra",
          name: null,
          description: "Decision-level description",
          displacedSkillId: null,
        }}
      />,
    );
    expect(screen.getAllByText("infra").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Decision-level description")).toBeTruthy();
    expect(
      screen.getByText("A skill was persisted for this run, but its content could not be loaded."),
    ).toBeTruthy();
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
