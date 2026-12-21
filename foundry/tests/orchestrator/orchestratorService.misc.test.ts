import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import {
  createHarness,
  makePlan,
  makePlanReview,
  makeExecutionReport,
} from "./helpers/orchestratorHarness.js";

describe("OrchestratorService getters", () => {
  it("exposes the injected repositories and clients", () => {
    const h = createHarness();
    const svc = new OrchestratorService(h.deps as never);

    expect(svc.getRunRepo()).toBe(h.runRepo);
    expect(svc.getArtifactRepo()).toBe(h.artifactRepo);
    expect(svc.getEventRepo()).toBe(h.eventRepo);
    expect(svc.getAgentSkillRepo()).toBe(h.agentSkillRepo);
    expect(svc.getLinearClient()).toBe(h.linearClient);
  });

  it("returns undefined for getAgentSkillRepo when none was configured", () => {
    const h = createHarness();
    const deps = { ...h.deps, agentSkillRepo: undefined };
    const svc = new OrchestratorService(deps as never);

    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });
});

describe("OrchestratorService.rejectPlan iterate-mode context injection", () => {
  it("forwards previousPlan, humanAnswers, researchedAnswers, and planReviewFindings from prior artifacts", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    h.addArtifact("Plan", makePlan({ planVersion: 2 }));
    h.addArtifact("HumanAnswers", {
      answers: [{ questionId: "q1", answer: "use postgres" }],
    });
    h.addArtifact("ResearchedAnswers", {
      summary: "researched",
      answers: [
        { questionId: "q2", question: "which cache?", answer: "redis", confidence: "high" as const },
      ],
      completedAt: new Date().toISOString(),
    });
    h.addArtifact("PlanReview", makePlanReview({ summary: "found issues" }));

    const svc = new OrchestratorService(h.deps as never);
    await svc.rejectPlan("run-1", "iterate please", "api", "iterate");

    expect(h.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        previousPlan: expect.objectContaining({ planVersion: 2 }),
        humanAnswers: [{ questionId: "q1", answer: "use postgres" }],
        researchedAnswers: [
          expect.objectContaining({ questionId: "q2", answer: "redis" }),
        ],
        planReviewFindings: expect.objectContaining({ summary: "found issues" }),
      }),
    );
  });

  it("omits iterate context entirely in 'fresh' mode", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    h.addArtifact("Plan", makePlan({ planVersion: 2 }));
    h.addArtifact("HumanAnswers", { answers: [{ questionId: "q1", answer: "x" }] });

    const svc = new OrchestratorService(h.deps as never);
    await svc.rejectPlan("run-1", "start over", "api", "fresh");

    expect(h.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.not.objectContaining({ humanAnswers: expect.anything() }),
    );
  });

  it("pauses for clarification when the re-plan after rejection has blocking questions", async () => {
    const h = createHarness({ state: RunState.AwaitingPlanApproval, planVersion: 2 });
    h.addArtifact("Plan", makePlan({ planVersion: 2 }));
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        planVersion: 3,
        openQuestions: [{ id: "q1", question: "Which cloud?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });

    const svc = new OrchestratorService(h.deps as never);
    const result = await svc.rejectPlan("run-1", "needs rework");

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(h.planReviewerAgent.run).not.toHaveBeenCalled();
  });
});

describe("OrchestratorService.runPlanning researched-answers context", () => {
  it("forwards prior researched answers into the re-plan", async () => {
    const h = createHarness({ state: RunState.Planning, planVersion: 1 });
    h.addArtifact("Plan", makePlan({ planVersion: 1 }));
    h.addArtifact("ResearchedAnswers", {
      summary: "researched",
      answers: [
        { questionId: "q1", question: "which env?", answer: "staging", confidence: "medium" as const },
      ],
      completedAt: new Date().toISOString(),
    });

    const svc = new OrchestratorService(h.deps as never);
    await svc.runPlanning("run-1");

    expect(h.plannerAgent.run).toHaveBeenCalledWith(
      expect.anything(),
      "run-1",
      expect.objectContaining({
        researchedAnswers: [expect.objectContaining({ questionId: "q1", answer: "staging" })],
      }),
    );
  });
});

describe("OrchestratorService.answerQuestions additional error/iteration paths", () => {
  it("throws when there is no Plan artifact at all", async () => {
    const h = createHarness({ state: RunState.HumanClarificationNeeded });
    const svc = new OrchestratorService(h.deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
    ).rejects.toThrow("No plan artifact found for run run-1");
  });

  it("throws when the TaskBundle artifact is missing after transitioning to Planning", async () => {
    const h = createHarness({ state: RunState.HumanClarificationNeeded });
    h.addArtifact(
      "Plan",
      makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }),
    );
    // No TaskBundle artifact added.
    const svc = new OrchestratorService(h.deps as never);

    await expect(
      svc.answerQuestions("run-1", [{ questionId: "q1", answer: "yes" }]),
    ).rejects.toThrow("No TaskBundle artifact found for run run-1");
  });

  it("loops back to HumanClarificationNeeded (not Failed) when blockers remain but max iterations are not yet reached", async () => {
    const h = createHarness({ state: RunState.HumanClarificationNeeded });
    h.addArtifact(
      "Plan",
      makePlan({ openQuestions: [{ id: "q1", question: "Required?", requiredForExecution: true }] }),
    );
    h.addArtifact("TaskBundle", {
      issue: { id: "LIN-1", title: "t", description: "d", labels: [], priority: 1 },
      repo: {
        name: "acme/widget",
        defaultBranch: "main",
        workingBranch: "ai/run-1",
        repoPath: "/tmp",
        allowedPaths: [],
        protectedPaths: [],
      },
      constraints: {
        requiredChecks: [],
        maxFilesChanged: 10,
        maxDiffLines: 500,
        forbiddenPatterns: [],
        mustNotTouch: [],
      },
      definitionOfDone: [],
    });
    // One prior clarification event (below MAX_CLARIFICATION_ITERATIONS = 3).
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        source: "planner-agent",
        payloadJson: {},
        createdAt: new Date(),
      },
    ]);
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Still required?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });

    const svc = new OrchestratorService(h.deps as never);
    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still unsure" }]);

    expect(result.state).toBe(RunState.HumanClarificationNeeded);
    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        payloadJson: expect.objectContaining({ iteration: 2 }),
      }),
    );
  });
});

describe("OrchestratorService comment formatters (direct, for full branch coverage)", () => {
  function getSvc() {
    const h = createHarness();
    return new OrchestratorService(h.deps as never) as unknown as Record<
      string,
      (...args: unknown[]) => string
    >;
  }

  it("formatExecutionReportComment omits the files section when nothing changed", () => {
    const svc = getSvc();
    const comment = svc.formatExecutionReportComment(makeExecutionReport({ filesChanged: [] }));
    expect(comment).not.toContain("Files changed");
  });

  it("formatExecutionReportComment collapses the file list behind <details> above the threshold", () => {
    const svc = getSvc();
    const manyFiles = Array.from({ length: 9 }, (_, i) => `src/file${i}.ts`);
    const comment = svc.formatExecutionReportComment(makeExecutionReport({ filesChanged: manyFiles }));
    expect(comment).toContain("<details>");
    expect(comment).toContain("<summary><strong>Files changed (9)</strong></summary>");
  });

  it("formatExecutionReportComment includes a Notes section when notes are present", () => {
    const svc = getSvc();
    const comment = svc.formatExecutionReportComment(
      makeExecutionReport({ notes: ["Watch out for X"] }),
    );
    expect(comment).toContain("### Notes");
    expect(comment).toContain("Watch out for X");
  });

  it("formatPlanReviewComment includes the affected step id when present", () => {
    const svc = getSvc();
    const comment = svc.formatPlanReviewComment(
      makePlanReview({
        findings: [
          {
            id: "f1",
            severity: "blocker",
            type: "risk",
            affectedStepId: "s2",
            title: "Missing validation",
            details: "Add input validation",
          },
        ],
        overallVerdict: "changes_requested",
      }),
    );
    expect(comment).toContain("(step s2)");
  });
});
