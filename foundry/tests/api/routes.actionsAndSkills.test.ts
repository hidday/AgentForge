import { describe, it, expect, vi, beforeEach } from "vitest";
import Fastify from "fastify";
import { registerApiRoutes } from "../../src/api/routes.js";
import { RunState } from "../../src/domain/runState.js";

function makeRun(overrides: Record<string, unknown> = {}) {
  return {
    id: "run-1",
    linearIssueId: "LIN-1",
    linearIssueIdentifier: "ENG-42",
    linearIssueDescription: "Test issue",
    linearIssueTitle: "Test Issue",
    linearIssueUrl: null,
    repo: "test/repo",
    branchName: "main",
    prNumber: null,
    state: RunState.Todo,
    planVersion: 1,
    approvedPlanVersion: 1,
    plannerRuntime: null,
    executorRuntime: null,
    reviewerRuntime: null,
    remediationRuntime: null,
    workingDirectory: "/tmp/does-not-matter",
    latestArtifactVersion: 3,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

async function buildApp(opts: { agentSkillRepo?: Record<string, unknown> | null } = {}) {
  const mockRunRepo = { findById: vi.fn(), findAll: vi.fn() };
  const mockArtifactRepo = { findByRunId: vi.fn().mockResolvedValue([]), create: vi.fn() };
  const mockEventRepo = { findByRunId: vi.fn().mockResolvedValue([]) };
  const agentSkillRepo = opts.agentSkillRepo === undefined ? null : opts.agentSkillRepo;

  const mockOrchestrator = {
    getRunRepo: () => mockRunRepo,
    getArtifactRepo: () => mockArtifactRepo,
    getEventRepo: () => mockEventRepo,
    getAgentSkillRepo: vi.fn().mockReturnValue(agentSkillRepo),
    getLinearClient: vi.fn(),
    answerQuestions: vi.fn(),
    approvePlan: vi.fn(),
    rejectPlan: vi.fn(),
    approveHumanReview: vi.fn(),
    handleCommand: vi.fn().mockResolvedValue(undefined),
    retryRun: vi.fn(),
    runPlanning: vi.fn(),
    runPlanRevision: vi.fn(),
    runPlanReview: vi.fn(),
    runExecution: vi.fn().mockResolvedValue(undefined),
    runReview: vi.fn(),
    runRemediation: vi.fn(),
    runManualReReview: vi.fn().mockResolvedValue(undefined),
    runManualPlanRevision: vi.fn().mockResolvedValue(undefined),
  };

  const mockEmitter = { on: vi.fn(), off: vi.fn(), emitChatReply: vi.fn() };
  const mockProcessRunner = {
    getActiveProcesses: vi.fn().mockReturnValue([]),
    getProcessOutput: vi.fn().mockReturnValue(null),
  };

  const app = Fastify({ logger: false });
  registerApiRoutes(app, mockOrchestrator as never, mockEmitter as never, mockProcessRunner as never);

  await app.ready();
  return { app, mockRunRepo, mockArtifactRepo, mockEventRepo, mockOrchestrator };
}

describe("GET /api/runs/:id/events", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns 404 when run is not found", async () => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);
    const res = await app.inject({ method: "GET", url: "/api/runs/missing/events" });
    expect(res.statusCode).toBe(404);
  });

  it("returns the run's events", async () => {
    const { app, mockRunRepo, mockEventRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockEventRepo.findByRunId.mockResolvedValue([{ id: "evt-1", eventType: "FOO" }]);
    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/events" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ events: [{ id: "evt-1", eventType: "FOO" }] });
  });
});

describe("GET /api/runs/:id/skills", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns empty results when there are no events and no agentSkillRepo", async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      injectedSkills: [],
      distillationDecision: null,
      distilledSkill: null,
    });
  });

  it("dedupes injected skill ids across multiple SKILL_INJECTION events", async () => {
    const skillA = { id: "skill-a", name: "A", description: "a", repo: "r", taskCategory: "cat" };
    const skillB = { id: "skill-b", name: "B", description: "b", repo: "r", taskCategory: "cat" };
    const agentSkillRepo = {
      findById: vi.fn((id: string) => Promise.resolve(id === "skill-a" ? skillA : id === "skill-b" ? skillB : null)),
      findByRepoCategoryNearTime: vi.fn(),
    };
    const { app, mockEventRepo } = await buildApp({ agentSkillRepo });
    mockEventRepo.findByRunId.mockResolvedValue([
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-a", "skill-b"] } },
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["skill-a"] } },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });

    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.injectedSkills).toHaveLength(2);
    expect(agentSkillRepo.findById).toHaveBeenCalledTimes(2);
  });

  it("skips an injected skill id that no longer resolves to a skill", async () => {
    const agentSkillRepo = { findById: vi.fn().mockResolvedValue(null), findByRepoCategoryNearTime: vi.fn() };
    const { app, mockEventRepo } = await buildApp({ agentSkillRepo });
    mockEventRepo.findByRunId.mockResolvedValue([
      { eventType: "SKILL_INJECTION", payloadJson: { skillIds: ["ghost"] } },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    expect(res.json().injectedSkills).toEqual([]);
  });

  it("reports a non-persisting distillation decision with defaults filled in", async () => {
    const { app, mockEventRepo } = await buildApp();
    mockEventRepo.findByRunId.mockResolvedValue([
      { eventType: "SKILL_DISTILLATION", payloadJson: { shouldPersist: false }, createdAt: new Date() },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    const body = res.json();
    expect(body.distillationDecision).toEqual({
      shouldPersist: false,
      reason: "",
      taskCategory: null,
      name: null,
      description: null,
      displacedSkillId: null,
    });
    expect(body.distilledSkill).toBeNull();
  });

  it("resolves the distilled skill directly by skillId when persisting", async () => {
    const skill = { id: "skill-x", name: "X", description: "desc-x", repo: "r", taskCategory: "cat" };
    const agentSkillRepo = {
      findById: vi.fn().mockResolvedValue(skill),
      findByRepoCategoryNearTime: vi.fn(),
    };
    const { app, mockEventRepo } = await buildApp({ agentSkillRepo });
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        eventType: "SKILL_DISTILLATION",
        payloadJson: { shouldPersist: true, skillId: "skill-x", name: "Custom Name" },
        createdAt: new Date(),
      },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    const body = res.json();
    expect(body.distilledSkill.id).toBe("skill-x");
    // explicit name in the payload wins over the skill's own name
    expect(body.distillationDecision.name).toBe("Custom Name");
    expect(body.distillationDecision.description).toBe("desc-x");
  });

  it("falls back to findByRepoCategoryNearTime when no skillId is given but the run resolves", async () => {
    const skill = { id: "skill-y", name: "Y", description: "desc-y", repo: "r", taskCategory: "cat" };
    const agentSkillRepo = {
      findById: vi.fn(),
      findByRepoCategoryNearTime: vi.fn().mockResolvedValue(skill),
    };
    const { app, mockEventRepo, mockRunRepo } = await buildApp({ agentSkillRepo });
    mockRunRepo.findById.mockResolvedValue(makeRun());
    const createdAt = new Date();
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        eventType: "SKILL_DISTILLATION",
        payloadJson: { shouldPersist: true, taskCategory: "cat" },
        createdAt,
      },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    const body = res.json();
    expect(body.distilledSkill.id).toBe("skill-y");
    expect(agentSkillRepo.findByRepoCategoryNearTime).toHaveBeenCalledWith("test/repo", "cat", createdAt);
  });

  it("does not look up a skill when persisting but the run can't be found", async () => {
    const agentSkillRepo = { findById: vi.fn(), findByRepoCategoryNearTime: vi.fn() };
    const { app, mockEventRepo, mockRunRepo } = await buildApp({ agentSkillRepo });
    mockRunRepo.findById.mockResolvedValue(null);
    mockEventRepo.findByRunId.mockResolvedValue([
      {
        eventType: "SKILL_DISTILLATION",
        payloadJson: { shouldPersist: true, taskCategory: "cat" },
        createdAt: new Date(),
      },
    ]);

    const res = await app.inject({ method: "GET", url: "/api/runs/run-1/skills" });
    expect(res.json().distilledSkill).toBeNull();
    expect(agentSkillRepo.findByRepoCategoryNearTime).not.toHaveBeenCalled();
  });
});

describe("plan/review manual action routes", () => {
  beforeEach(() => vi.clearAllMocks());

  it("approve-plan triggers execution in the background and returns the new state", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));

    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/approve-plan",
      payload: { note: "looks good" },
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Implementing });
    expect(mockOrchestrator.approvePlan).toHaveBeenCalledWith("run-1", { note: "looks good" });
    expect(mockOrchestrator.runExecution).toHaveBeenCalledWith("run-1", { note: "looks good" });
  });

  it("approve-plan logs but does not fail the request when background execution rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockResolvedValue(makeRun({ state: RunState.Implementing }));
    mockOrchestrator.runExecution.mockRejectedValue(new Error("execution failed"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(res.statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("approve-plan returns 400 when the orchestrator throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approvePlan.mockRejectedValue(new Error("not approvable"));

    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-plan" });

    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "not approvable" });
  });

  it("re-review-plan returns 200 immediately and fires the manual re-review in the background", async () => {
    const { app, mockOrchestrator } = await buildApp();
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, runId: "run-1" });
    expect(mockOrchestrator.runManualReReview).toHaveBeenCalledWith("run-1", { note: undefined });
  });

  it("re-review-plan logs but does not fail the request when the background task rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualReReview.mockRejectedValue(new Error("re-review failed"));
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/re-review-plan" });
    expect(res.statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("revise-plan returns 200 immediately and fires the manual revision in the background", async () => {
    const { app, mockOrchestrator } = await buildApp();
    const res = await app.inject({
      method: "POST",
      url: "/api/runs/run-1/actions/revise-plan",
      payload: { note: "please tighten scope" },
    });
    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.runManualPlanRevision).toHaveBeenCalledWith("run-1", { note: "please tighten scope" });
  });

  it("revise-plan logs but does not fail the request when the background task rejects", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.runManualPlanRevision.mockRejectedValue(new Error("revision failed"));
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/revise-plan" });
    expect(res.statusCode).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  it("approve-review returns the updated state on success", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockResolvedValue(makeRun({ state: RunState.Done }));
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, state: RunState.Done });
  });

  it("approve-review returns 400 when the orchestrator throws", async () => {
    const { app, mockOrchestrator } = await buildApp();
    mockOrchestrator.approveHumanReview.mockRejectedValue(new Error("nope"));
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/approve-review" });
    expect(res.statusCode).toBe(400);
  });
});

describe("pause/resume routes", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each(["pause", "resume"] as const)("%s returns 404 when the run is not found", async (action) => {
    const { app, mockRunRepo } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(null);
    const res = await app.inject({ method: "POST", url: `/api/runs/run-1/actions/${action}` });
    expect(res.statusCode).toBe(404);
  });

  it("pause sends a pause-ai command for the run's linear issue", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/pause" });
    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "pause-ai" });
  });

  it("resume sends a resume-ai command for the run's linear issue", async () => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    const res = await app.inject({ method: "POST", url: "/api/runs/run-1/actions/resume" });
    expect(res.statusCode).toBe(200);
    expect(mockOrchestrator.handleCommand).toHaveBeenCalledWith("LIN-1", { type: "resume-ai" });
  });

  it.each(["pause", "resume"] as const)("%s returns 400 when handleCommand throws", async (action) => {
    const { app, mockRunRepo, mockOrchestrator } = await buildApp();
    mockRunRepo.findById.mockResolvedValue(makeRun());
    mockOrchestrator.handleCommand.mockRejectedValue(new Error("bad command"));
    const res = await app.inject({ method: "POST", url: `/api/runs/run-1/actions/${action}` });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toEqual({ error: "bad command" });
  });
});
