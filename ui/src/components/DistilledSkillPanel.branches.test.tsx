import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DistilledSkillPanel } from "./DistilledSkillPanel.tsx";
import type { DistillationDecision, SkillDocument } from "@/api/client.ts";

vi.mock("@/components/Markdown.tsx", () => ({
  Markdown: ({ children }: { children: string }) => (
    <div data-testid="markdown-content">{children}</div>
  ),
}));

const baseDecision: DistillationDecision = {
  shouldPersist: true,
  reason: "some reason",
  taskCategory: null,
  name: null,
  description: null,
  displacedSkillId: null,
};

const baseSkill: SkillDocument = {
  id: "skill-1",
  repoSlug: "org/repo",
  name: null,
  description: null,
  taskCategory: "some-category",
  skillMarkdown: "# content",
  utilityScore: 0,
  lastUsedAt: "2024-01-01T00:00:00Z",
};

describe("DistilledSkillPanel - skillName/skillDescription fallback chain", () => {
  it("falls back to the distilled skill's taskCategory when no name is available anywhere", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={{ ...baseSkill, taskCategory: "my-task-category" }}
        distillationDecision={baseDecision}
      />,
    );
    expect(screen.getAllByText("my-task-category").length).toBeGreaterThan(0);
  });

  it("falls back to the distillation decision's taskCategory when the skill has none", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={{ ...baseSkill, taskCategory: null as unknown as string }}
        distillationDecision={{ ...baseDecision, taskCategory: "decision-category" }}
      />,
    );
    expect(screen.getAllByText("decision-category").length).toBeGreaterThan(0);
  });

  it("falls back to the literal 'distilled-skill' when no name or category is available", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={baseDecision}
      />,
    );
    expect(screen.getByText("distilled-skill")).toBeDefined();
  });

  it("renders no description paragraph when neither the skill nor the decision has one", () => {
    render(
      <DistilledSkillPanel distilledSkill={null} distillationDecision={baseDecision} />,
    );
    // No export preview either, since it requires both distilledSkill and skillDescription.
    expect(screen.queryByText(/SKILL.md export preview/i)).toBeNull();
  });

  it("shows the displaced skill id (truncated) when one is present", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={baseSkill}
        distillationDecision={{ ...baseDecision, displacedSkillId: "12345678-abcd" }}
      />,
    );
    expect(screen.getByText(/Displaced skill: 12345678/)).toBeDefined();
  });

  it("does not show a displaced skill line when displacedSkillId is null", () => {
    render(
      <DistilledSkillPanel distilledSkill={baseSkill} distillationDecision={baseDecision} />,
    );
    expect(screen.queryByText(/Displaced skill:/)).toBeNull();
  });
});
