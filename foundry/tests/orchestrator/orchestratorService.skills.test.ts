import { describe, it, expect } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";
import { RunState } from "../../src/domain/runState.js";
import { RunEvent } from "../../src/domain/runEvent.js";
import { createHarness, makePlan, makeTaskBundle } from "./helpers/orchestratorHarness.js";

describe("OrchestratorService skill retrieval and metrics (via startRun / run completion)", () => {
  it("does not query skills when no agentSkillRepo is configured", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    const deps = { ...h.deps, agentSkillRepo: undefined };
    const svc = new OrchestratorService(deps as never);

    await svc.startRun("LIN-1");

    expect(h.eventRepo.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "SKILL_INJECTION" }),
    );
  });

  it("queries top-k relevant skills using the issue title/description and records a SKILL_INJECTION event", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.agentSkillRepo.findTopKByRelevance.mockResolvedValue([
      { id: "skill-1", repoSlug: "acme/widget", name: "n", description: "d", taskCategory: "lint", skillMarkdown: "md", utilityScore: 0.5, lastUsedAt: new Date() },
    ]);
    const svc = new OrchestratorService(h.deps as never);

    await svc.startRun("LIN-1");

    expect(h.agentSkillRepo.findTopKByRelevance).toHaveBeenCalledWith(
      "acme/widget",
      expect.stringContaining("Some issue"),
      expect.any(Number),
    );
    expect(h.eventRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "SKILL_INJECTION",
        payloadJson: { skillIds: ["skill-1"] },
      }),
    );
  });

  it("does not record a SKILL_INJECTION event when no skills are relevant", async () => {
    const h = createHarness();
    h.runRepo.findActiveByIssueId.mockResolvedValue(null);
    h.agentSkillRepo.findTopKByRelevance.mockResolvedValue([]);
    const svc = new OrchestratorService(h.deps as never);

    await svc.startRun("LIN-1");

    expect(h.eventRepo.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "SKILL_INJECTION" }),
    );
  });

  it("increments success metrics and archives low-utility skills when a run completes (Done)", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview });
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1", "skill-2"] },
        createdAt: new Date(),
      },
    ]);
    const svc = new OrchestratorService(h.deps as never);

    await svc.approveHumanReview("run-1");

    expect(h.agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-1");
    expect(h.agentSkillRepo.incrementSuccess).toHaveBeenCalledWith("skill-2");
    expect(h.agentSkillRepo.archiveIfLowUtility).toHaveBeenCalledTimes(2);
  });

  it("deduplicates skill IDs across multiple SKILL_INJECTION events (initial plan + replans)", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview });
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
      {
        id: "e2",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1", "skill-2"] },
        createdAt: new Date(),
      },
    ]);
    const svc = new OrchestratorService(h.deps as never);

    await svc.approveHumanReview("run-1");

    expect(h.agentSkillRepo.incrementSuccess).toHaveBeenCalledTimes(2);
  });

  it("increments failure metrics when a run fails (Failed terminal state)", async () => {
    const h = createHarness({ state: RunState.HumanClarificationNeeded });
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
      {
        id: "e2",
        runId: "run-1",
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        source: "planner-agent",
        payloadJson: {},
        createdAt: new Date(),
      },
      {
        id: "e3",
        runId: "run-1",
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        source: "planner-agent",
        payloadJson: {},
        createdAt: new Date(),
      },
      {
        id: "e4",
        runId: "run-1",
        eventType: RunEvent.NEEDS_HUMAN_CLARIFICATION,
        source: "planner-agent",
        payloadJson: {},
        createdAt: new Date(),
      },
    ]);
    h.addArtifact("Plan", makePlan({ openQuestions: [{ id: "q1", question: "Still?", requiredForExecution: true }] }));
    h.addArtifact("TaskBundle", makeTaskBundle());
    h.plannerAgent.run.mockImplementation(async () => {
      const plan = makePlan({
        planVersion: 2,
        openQuestions: [{ id: "q1", question: "Still?", requiredForExecution: true }],
      });
      h.addArtifact("Plan", plan, plan.planVersion);
      return plan;
    });
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.answerQuestions("run-1", [{ questionId: "q1", answer: "still unclear" }]);

    expect(result.state).toBe(RunState.Failed);
    expect(h.agentSkillRepo.incrementFailure).toHaveBeenCalledWith("skill-1");
  });

  it("swallows per-skill metric update errors and logs a warning without failing the run", async () => {
    const h = createHarness({ state: RunState.ReadyForHumanReview });
    h.eventRepo.findByRunId.mockResolvedValue([
      {
        id: "e1",
        runId: "run-1",
        eventType: "SKILL_INJECTION",
        source: "orchestrator",
        payloadJson: { skillIds: ["skill-1"] },
        createdAt: new Date(),
      },
    ]);
    h.agentSkillRepo.incrementSuccess.mockRejectedValue(new Error("db down"));
    const svc = new OrchestratorService(h.deps as never);

    const result = await svc.approveHumanReview("run-1");

    expect(result.state).toBe(RunState.Done);
    expect(h.logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ runId: "run-1", skillId: "skill-1", error: "db down" }),
      "Failed to update skill metric",
    );
  });
});
