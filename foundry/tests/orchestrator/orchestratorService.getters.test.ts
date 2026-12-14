import { describe, it, expect, vi } from "vitest";
import { OrchestratorService } from "../../src/orchestrator/orchestratorService.js";

function buildDeps() {
  const runRepo = { findActiveByIssueId: vi.fn(), findById: vi.fn(), findAll: vi.fn(), create: vi.fn(), findByIssueId: vi.fn(), update: vi.fn(), updateState: vi.fn() };
  const artifactRepo = { create: vi.fn(), findByRunId: vi.fn(), findLatestByType: vi.fn() };
  const eventRepo = { create: vi.fn(), findByRunId: vi.fn() };
  const linearClient = { getIssue: vi.fn(), postComment: vi.fn(), getRelatedContext: vi.fn() };
  const agentSkillRepo = {
    findTopKByRelevance: vi.fn(),
    incrementSuccess: vi.fn(),
    incrementFailure: vi.fn(),
    archiveIfLowUtility: vi.fn(),
  };
  return {
    runRepo,
    artifactRepo,
    eventRepo,
    linearClient,
    agentSkillRepo,
    deps: {
      runRepo,
      artifactRepo,
      eventRepo,
      linearClient,
      githubClient: { getDefaultBranch: vi.fn(), getPRDiff: vi.fn() },
      gitService: { setupRunWorktree: vi.fn(), assertBranch: vi.fn(), commitAndPush: vi.fn(), removeWorktree: vi.fn(), resolveMainRepoPath: vi.fn() },
      repoRegistry: { resolveForIssue: vi.fn(), resolveWorkingDirectory: vi.fn(), validateWorkingDirectory: vi.fn(), getRepoByName: vi.fn(), getDefaultRepo: vi.fn() },
      linearSync: { syncState: vi.fn() },
      githubSync: { syncState: vi.fn(), postReviewFindings: vi.fn(), postRemediationResolutions: vi.fn() },
      plannerAgent: { run: vi.fn() },
      planReviewerAgent: { run: vi.fn() },
      planReviserAgent: { run: vi.fn() },
      executorAgent: { run: vi.fn() },
      reviewerAgent: { run: vi.fn() },
      remediationAgent: { run: vi.fn() },
      agentSkillRepo,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
    },
  };
}

describe("OrchestratorService accessor methods", () => {
  it("exposes the injected runRepo, artifactRepo, eventRepo, agentSkillRepo, and linearClient unchanged", () => {
    const { deps, runRepo, artifactRepo, eventRepo, linearClient, agentSkillRepo } = buildDeps();
    const svc = new OrchestratorService(deps as never);

    expect(svc.getRunRepo()).toBe(runRepo);
    expect(svc.getArtifactRepo()).toBe(artifactRepo);
    expect(svc.getEventRepo()).toBe(eventRepo);
    expect(svc.getLinearClient()).toBe(linearClient);
    expect(svc.getAgentSkillRepo()).toBe(agentSkillRepo);
  });

  it("returns undefined for getAgentSkillRepo when none was injected", () => {
    const { deps } = buildDeps();
    const depsWithoutSkills = { ...deps, agentSkillRepo: undefined };
    const svc = new OrchestratorService(depsWithoutSkills as never);

    expect(svc.getAgentSkillRepo()).toBeUndefined();
  });
});
