import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { DistilledSkillPanel } from "./DistilledSkillPanel.tsx";

describe("DistilledSkillPanel extra2 coverage", () => {
  it("falls back to 'distilled-skill' when no name/taskCategory is available anywhere", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={{
          shouldPersist: true,
          reason: "novel pattern",
          taskCategory: null,
          name: null,
          description: null,
          displacedSkillId: null,
        }}
      />,
    );
    expect(screen.getByText("distilled-skill")).toBeTruthy();
  });

  it("omits the description paragraph entirely when neither source provides one", () => {
    render(
      <DistilledSkillPanel
        distilledSkill={null}
        distillationDecision={{
          shouldPersist: true,
          reason: "novel pattern",
          taskCategory: "infra-setup",
          name: null,
          description: null,
          displacedSkillId: null,
        }}
      />,
    );
    expect(screen.getAllByText("infra-setup")).toHaveLength(2);
    expect(
      screen.getByText("A skill was persisted for this run, but its content could not be loaded."),
    ).toBeTruthy();
  });
});
